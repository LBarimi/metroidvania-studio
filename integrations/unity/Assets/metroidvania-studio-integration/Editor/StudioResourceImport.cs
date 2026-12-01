using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using UnityEditor;
using UnityEngine;
using UnityEngine.Tilemaps;

namespace MetroidvaniaStudio.Integration.Editor
{
    public static class StudioResourceImport
    {
        public const string ImportRoot = "Assets/MetroidvaniaStudioImports";
        public static string Hash(byte[] bytes) { using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant(); }
        public static StudioResourceLibrary Create(CatalogData catalog, int ppu, IReadOnlyDictionary<string, byte[]> textures)
        {
            if (catalog == null || catalog.materials == null || catalog.objects == null) throw new InvalidOperationException("Resource catalog is missing.");
            var identity = new StringBuilder(JsonUtility.ToJson(catalog)).Append(':').Append(ppu);
            foreach (var pair in textures.OrderBy(pair => pair.Key, StringComparer.Ordinal)) identity.Append('\n').Append(pair.Key).Append(':').Append(Hash(pair.Value));
            string folder = ImportRoot + "/Resources-" + Hash(Encoding.UTF8.GetBytes(identity.ToString())).Substring(0, 24);
            string libraryPath = folder + "/Resources.asset";
            var existing = AssetDatabase.LoadAssetAtPath<StudioResourceLibrary>(libraryPath); if (existing) return existing;
            Directory.CreateDirectory(folder); AssetDatabase.Refresh();
            var library = ScriptableObject.CreateInstance<StudioResourceLibrary>(); library.ppu = ppu;
            try
            {
                AssetDatabase.CreateAsset(library, libraryPath);
                var loaded = new Dictionary<string, Texture2D>(StringComparer.Ordinal);
                foreach (var pair in textures)
                {
                    string asset = folder + "/Texture-" + Hash(pair.Value).Substring(0, 24) + ".png";
                    if (!File.Exists(asset)) File.WriteAllBytes(asset, pair.Value);
                    AssetDatabase.ImportAsset(asset, ImportAssetOptions.ForceSynchronousImport);
                    var importer = AssetImporter.GetAtPath(asset) as TextureImporter;
                    if (!importer) throw new InvalidOperationException("Unsupported texture data.");
                    importer.textureType = TextureImporterType.Default; importer.isReadable = true; importer.mipmapEnabled = false;
                    importer.npotScale = TextureImporterNPOTScale.None; importer.filterMode = FilterMode.Point;
                    importer.textureCompression = TextureImporterCompression.Uncompressed; importer.maxTextureSize = 16384;
                    importer.spritePixelsPerUnit = ppu; importer.SaveAndReimport();
                    loaded[pair.Key] = AssetDatabase.LoadAssetAtPath<Texture2D>(asset);
                }
                PopulateLibrary(library, catalog, ppu, loaded, obj => AssetDatabase.AddObjectToAsset(obj, library));
                EditorUtility.SetDirty(library); AssetDatabase.SaveAssets(); return library;
            }
            catch { AssetDatabase.DeleteAsset(folder); if (library) UnityEngine.Object.DestroyImmediate(library); throw; }
        }

        /// <summary>Builds a self-contained in-memory library safe to register inside ScriptedImporter.OnImportAsset without mutating AssetDatabase.</summary>
        public static StudioResourceLibrary CreateInMemory(CatalogData catalog, int ppu, IReadOnlyDictionary<string, byte[]> textures, Action<string, UnityEngine.Object> registerSubAsset)
        {
            if (catalog == null || catalog.materials == null || catalog.objects == null) throw new InvalidOperationException("Resource catalog is missing.");
            var library = ScriptableObject.CreateInstance<StudioResourceLibrary>();
            library.name = "Resources";
            library.ppu = ppu;
            registerSubAsset("resources", library);
            var loaded = new Dictionary<string, Texture2D>(StringComparer.Ordinal);
            int texIdx = 0;
            foreach (var pair in textures.OrderBy(p => p.Key, StringComparer.Ordinal))
            {
                var texture = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                if (!ImageConversion.LoadImage(texture, pair.Value, false))
                    throw new InvalidOperationException("Unsupported texture data: " + pair.Key);
                texture.name = "Texture-" + (texIdx++);
                texture.filterMode = FilterMode.Point;
                texture.wrapMode = TextureWrapMode.Clamp;
                registerSubAsset("tex_" + texIdx, texture);
                loaded[pair.Key] = texture;
            }
            int subIdx = 0;
            PopulateLibrary(library, catalog, ppu, loaded, obj => registerSubAsset("sub_" + (subIdx++), obj));
            return library;
        }

        private static void PopulateLibrary(StudioResourceLibrary library, CatalogData catalog, int ppu, IReadOnlyDictionary<string, Texture2D> loaded, Action<UnityEngine.Object> register)
        {
            Sprite MakeSprite(SpriteData data, string name)
            {
                if (!loaded.TryGetValue(data.asset, out var texture) || data.width < 1 || data.height < 1 || data.x < 0 || data.y < 0
                    || (long)data.x + data.width > texture.width || (long)data.y + data.height > texture.height) throw new InvalidOperationException("Invalid sprite rectangle: " + name);
                var sprite = Sprite.Create(texture, new Rect(data.x, data.y, data.width, data.height), new Vector2(.5f, .5f), ppu, 0, SpriteMeshType.FullRect);
                sprite.name = name;
                register(sprite); return sprite;
            }
            foreach (var material in catalog.materials)
            {
                var seenKeys = new Dictionary<string, int>(StringComparer.Ordinal);
                foreach (var data in material.sprites)
                {
                    if (data.width != 16 || data.height != 16 || data.shape < 0 || data.shape > 4) throw new InvalidOperationException("Terrain sprites must be 16 by 16 pixels with a supported shape.");
                    var shape = (TileShape)data.shape;
                    string baseName = material.id + ":" + data.shape + ":" + data.mask;
                    seenKeys.TryGetValue(baseName, out int seenCount);
                    seenKeys[baseName] = seenCount + 1;
                    string tileName = seenCount == 0 ? baseName : baseName + ":v" + seenCount;
                    var tile = ScriptableObject.CreateInstance<Tile>(); tile.name = tileName;
                    tile.sprite = MakeSprite(data, tile.name);
                    tile.colliderType = shape == TileShape.Solid && !StudioRoomBuilder.IsTraversal(material.id) ? Tile.ColliderType.Grid : Tile.ColliderType.None;
                    register(tile);
                    library.tiles.Add(new StudioResourceLibrary.TileEntry { material = material.id, mask = data.mask, shape = shape, weight = data.weight > 0 ? data.weight : 1, tile = tile });
                }
                if (material.autoRules != null)
                {
                    for (int rawIndex = 0; rawIndex < material.autoRules.Count; rawIndex++)
                    {
                        var rule = material.autoRules[rawIndex];
                        if (rule == null || !rule.enabled || string.IsNullOrWhiteSpace(rule.sprite?.asset)) continue;
                        var ruleSprite = MakeSprite(rule.sprite, material.id + ":rule:" + rawIndex);
                        library.autoRules.Add(new StudioResourceLibrary.AutoRuleEntry
                        {
                            material = material.id, ruleIndex = rawIndex, id = rule.id, name = rule.name, pattern = rule.pattern,
                            chance = rule.chance, offsetX = rule.offsetX, offsetY = rule.offsetY,
                            alpha = rule.alpha, enabled = rule.enabled, sprite = ruleSprite
                        });
                    }
                }
            }
            foreach (var definition in catalog.objects)
                if (!string.IsNullOrWhiteSpace(definition.sprite?.asset)) library.objects.Add(new StudioResourceLibrary.ObjectEntry { definition = definition.id, sprite = MakeSprite(definition.sprite, definition.id) });
        }

        public static string[] TextureNames(CatalogData catalog)
        {
            return catalog.materials.SelectMany(material => material.sprites)
                .Concat(catalog.materials.Where(m => m.autoRules != null).SelectMany(m => m.autoRules).Where(r => r != null && r.enabled && !string.IsNullOrWhiteSpace(r.sprite?.asset)).Select(r => r.sprite))
                .Concat(catalog.objects.Where(item => !string.IsNullOrWhiteSpace(item.sprite?.asset)).Select(item => item.sprite))
                .Select(sprite => sprite.asset).Distinct(StringComparer.Ordinal).ToArray();
        }
        public static string ResolveTexturePath(string directory, string relative)
        {
            string root = Path.GetFullPath(directory).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (string.IsNullOrWhiteSpace(relative) || Path.IsPathRooted(relative)) throw new InvalidOperationException("Texture names must be relative to the resource directory.");
            string candidate = Path.GetFullPath(Path.Combine(root, relative));
            if (!candidate.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Texture path leaves the selected resource directory.");
            return candidate;
        }
    }
}
