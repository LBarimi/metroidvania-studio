using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace MetroidvaniaStudio.Integration.Editor
{
    /// <summary>
    /// Native Unity importer for .mvmap files and deferred auto-reimporter for .map.json files
    /// placed inside a Unity project alongside a .studio/catalog.json or catalog.json.
    /// </summary>
    [ScriptedImporter(1, "mvmap")]
    public sealed class StudioMapAssetImporter : ScriptedImporter
    {
        public string catalogRelativePath = "";
        public string resourceRootRelativePath = "";
        public string roomId = "";

        public override void OnImportAsset(AssetImportContext ctx)
        {
            string fullPath = Path.GetFullPath(ctx.assetPath);
            string json = File.ReadAllText(fullPath, new UTF8Encoding(false, true));
            var document = StudioRoomBuilder.Parse(json);
            if (!TryLocateWorkspace(fullPath, catalogRelativePath, resourceRootRelativePath, out string catalogPath, out string resourceRoot))
            {
                var fallback = new TextAsset(json);
                ctx.AddObjectToAsset("map", fallback);
                ctx.SetMainObject(fallback);
                return;
            }
            RegisterDependencyIfInProject(ctx, catalogPath);
            var catalog = JsonUtility.FromJson<CatalogData>(File.ReadAllText(catalogPath, new UTF8Encoding(false, true)).TrimStart('\uFEFF'));
            var profile = MapCameraSettings.Resolve(document, catalog.camera);
            var textures = new Dictionary<string, byte[]>(StringComparer.Ordinal);
            foreach (string name in StudioResourceImport.TextureNames(catalog))
            {
                string texPath = StudioResourceImport.ResolveTexturePath(resourceRoot, name);
                RegisterDependencyIfInProject(ctx, texPath);
                textures[name] = File.ReadAllBytes(texPath);
            }
            var library = StudioResourceImport.CreateInMemory(catalog, profile.ppu, textures, (id, obj) => ctx.AddObjectToAsset(id, obj));
            GameObject built = string.IsNullOrWhiteSpace(roomId)
                ? StudioRoomBuilder.BuildWorld(document, library)
                : StudioRoomBuilder.Build(document, roomId, library);
            ctx.AddObjectToAsset("world", built);
            ctx.SetMainObject(built);
        }

        private static void RegisterDependencyIfInProject(AssetImportContext ctx, string absolutePath)
        {
            string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, "..")).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string full = Path.GetFullPath(absolutePath);
            if (full.StartsWith(projectRoot, StringComparison.OrdinalIgnoreCase))
            {
                string relative = full.Substring(projectRoot.Length).Replace('\\', '/');
                if (relative.StartsWith("Assets/", StringComparison.OrdinalIgnoreCase) || relative.StartsWith("Packages/", StringComparison.OrdinalIgnoreCase))
                    ctx.DependsOnSourceAsset(relative);
            }
        }

        internal static bool TryLocateWorkspace(string mapFile, string catalogOverride, string resourceOverride, out string catalogPath, out string resourceRoot)
        {
            string dir = Path.GetDirectoryName(mapFile) ?? "";
            bool hasCatalogOverride = !string.IsNullOrWhiteSpace(catalogOverride);
            bool hasResourceOverride = !string.IsNullOrWhiteSpace(resourceOverride);
            if (hasCatalogOverride || hasResourceOverride)
            {
                catalogPath = hasCatalogOverride ? Path.GetFullPath(Path.Combine(dir, catalogOverride)) : "";
                resourceRoot = hasResourceOverride ? Path.GetFullPath(Path.Combine(dir, resourceOverride)) : "";
                if (!hasCatalogOverride && hasResourceOverride)
                {
                    string studioCat = Path.Combine(resourceRoot, ".studio", "catalog.json");
                    string flatCat = Path.Combine(resourceRoot, "catalog.json");
                    catalogPath = File.Exists(studioCat) ? studioCat : flatCat;
                }
                else if (hasCatalogOverride && !hasResourceOverride)
                {
                    string catDir = Path.GetDirectoryName(catalogPath) ?? dir;
                    resourceRoot = Path.GetFileName(catDir).Equals(".studio", StringComparison.OrdinalIgnoreCase)
                        ? (Path.GetDirectoryName(catDir) ?? catDir) : catDir;
                }
                return File.Exists(catalogPath) && Directory.Exists(resourceRoot);
            }
            string current = dir;
            for (int depth = 0; depth < 6 && !string.IsNullOrEmpty(current); depth++)
            {
                string studioCatalog = Path.Combine(current, ".studio", "catalog.json");
                string flatCatalog = Path.Combine(current, "catalog.json");
                if (File.Exists(studioCatalog)) { catalogPath = studioCatalog; resourceRoot = current; return true; }
                if (File.Exists(flatCatalog)) { catalogPath = flatCatalog; resourceRoot = current; return true; }
                current = Path.GetDirectoryName(current);
            }
            catalogPath = "";
            resourceRoot = "";
            return false;
        }
    }

    public sealed class StudioMapJsonPostprocessor : AssetPostprocessor
    {
        private static readonly HashSet<string> PendingAssets = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private static bool scheduled;

        private static void OnPostprocessAllAssets(string[] importedAssets, string[] deletedAssets, string[] movedAssets, string[] movedFromAssetPaths)
        {
            bool added = false;
            foreach (string assetPath in importedAssets)
            {
                if (assetPath.EndsWith(".map.json", StringComparison.OrdinalIgnoreCase))
                    added |= PendingAssets.Add(assetPath);
            }
            if (added && !scheduled)
            {
                scheduled = true;
                EditorApplication.delayCall += ProcessPending;
            }
        }

        private static void ProcessPending()
        {
            scheduled = false;
            if (PendingAssets.Count == 0) return;
            var batch = new List<string>(PendingAssets);
            PendingAssets.Clear();
            foreach (string assetPath in batch)
            {
                string fullPath = Path.GetFullPath(assetPath);
                if (!File.Exists(fullPath)) continue;
                if (!StudioMapAssetImporter.TryLocateWorkspace(fullPath, "", "", out string catalogPath, out string resourceRoot)) continue;
                try
                {
                    var document = StudioRoomBuilder.Parse(File.ReadAllText(fullPath, new UTF8Encoding(false, true)));
                    var catalog = JsonUtility.FromJson<CatalogData>(File.ReadAllText(catalogPath, new UTF8Encoding(false, true)).TrimStart('\uFEFF'));
                    var profile = MapCameraSettings.Resolve(document, catalog.camera);
                    var textures = new Dictionary<string, byte[]>(StringComparer.Ordinal);
                    foreach (string name in StudioResourceImport.TextureNames(catalog))
                        textures[name] = File.ReadAllBytes(StudioResourceImport.ResolveTexturePath(resourceRoot, name));
                    var library = StudioResourceImport.Create(catalog, profile.ppu, textures);
                    string sourceGuid = AssetDatabase.AssetPathToGUID(assetPath) ?? "";
                    string prefabPath = ResolveOutputPrefabPath(assetPath, sourceGuid);
                    if (string.IsNullOrEmpty(prefabPath))
                    {
                        Debug.LogWarning("[Metroidvania Studio] Preserved existing prefab assets; skipped auto-import for " + assetPath);
                        continue;
                    }
                    GameObject built = StudioRoomBuilder.BuildWorld(document, library);
                    var worldComp = built.GetComponent<StudioImportedWorld>();
                    if (worldComp != null) worldComp.sourceMapGuid = sourceGuid;
                    try { PrefabUtility.SaveAsPrefabAsset(built, prefabPath); }
                    finally { UnityEngine.Object.DestroyImmediate(built); }
                }
                catch (Exception ex)
                {
                    Debug.LogWarning("[Metroidvania Studio] Auto-import skipped for " + assetPath + ": " + ex.Message);
                }
            }
        }

        private static string ResolveOutputPrefabPath(string mapAssetPath, string sourceGuid)
        {
            string stem = mapAssetPath.Substring(0, mapAssetPath.Length - ".map.json".Length);
            string primary = stem + ".prefab";
            string fallback = stem + ".map.prefab";
            var candidates = new List<string> { primary, fallback };
            if (!string.IsNullOrEmpty(sourceGuid))
            {
                string shortGuid = sourceGuid.Length >= 8 ? sourceGuid.Substring(0, 8) : sourceGuid;
                candidates.Add(stem + "." + shortGuid + ".prefab");
                if (shortGuid != sourceGuid) candidates.Add(stem + "." + sourceGuid + ".prefab");
            }

            // 1. Prefer an existing prefab already owned by this exact source map GUID.
            if (!string.IsNullOrEmpty(sourceGuid))
            {
                foreach (string candidate in candidates)
                    if (IsOwnedBySourceGuid(candidate, sourceGuid)) return candidate;
            }

            // 2. Otherwise pick the first free target (or legacy untagged primary generated prefab).
            for (int i = 0; i < candidates.Count; i++)
            {
                string candidate = candidates[i];
                if (IsAvailablePrefabTarget(candidate, allowLegacyUntagged: i == 0))
                {
                    if (i > 0)
                        Debug.LogWarning("[Metroidvania Studio] Existing prefab preserved at " + primary + "; writing imported world to " + candidate);
                    return candidate;
                }
            }
            return "";
        }

        private static bool IsOwnedBySourceGuid(string prefabAssetPath, string sourceGuid)
        {
            if (string.IsNullOrEmpty(sourceGuid)) return false;
            string full = Path.GetFullPath(prefabAssetPath);
            if (!File.Exists(full)) return false;
            var existing = AssetDatabase.LoadAssetAtPath<GameObject>(prefabAssetPath);
            if (existing == null) return false;
            var world = existing.GetComponent<StudioImportedWorld>();
            return world != null && string.Equals(world.sourceMapGuid, sourceGuid, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsAvailablePrefabTarget(string prefabAssetPath, bool allowLegacyUntagged)
        {
            string full = Path.GetFullPath(prefabAssetPath);
            if (!File.Exists(full)) return true;
            if (!allowLegacyUntagged) return false;
            var existing = AssetDatabase.LoadAssetAtPath<GameObject>(prefabAssetPath);
            if (existing == null) return false;
            var world = existing.GetComponent<StudioImportedWorld>();
            return world != null && string.IsNullOrEmpty(world.sourceMapGuid);
        }
    }
}
