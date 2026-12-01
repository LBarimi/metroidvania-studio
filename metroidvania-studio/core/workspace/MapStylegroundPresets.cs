using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using MetroidvaniaStudio.Primitives;

namespace MetroidvaniaStudio
{
    /// <summary>Bundled parallax backdrop presets matched to the studio's five biome tilesets.</summary>
    public static class MapStylegroundPresets
    {
        public sealed record LayerSpec(string Name, MapLayer Layer, string Texture, float ScrollX, float ScrollY, float Alpha, bool LoopX, bool LoopY);
        public sealed record Preset(string Id, Color AnchorColor, LayerSpec[] Layers);

        private static readonly Preset[] AllPresets =
        [
            new("grassland", ParseColor("#638851"),
            [
                new("Grassland Sky", MapLayer.BackgroundDecals, "Textures/bg/grassland/01-sky.png", 0.05f, 0.02f, 1f, true, false),
                new("Grassland Mountains", MapLayer.BackgroundDecals, "Textures/bg/grassland/02-mountains.png", 0.2f, 0.1f, 1f, true, false),
                new("Grassland Hills & Trees", MapLayer.BackgroundDecals, "Textures/bg/grassland/03-hills-trees.png", 0.45f, 0.25f, 1f, true, false),
                new("Grassland Mist (FG)", MapLayer.ForegroundDecals, "Textures/bg/grassland/04-mist-fg.png", 1.15f, 1.05f, 0.85f, true, false)
            ]),
            new("ancient-ruins", ParseColor("#8C9073"),
            [
                new("Ruins Night Sky", MapLayer.BackgroundDecals, "Textures/bg/ancient-ruins/01-sky.png", 0.05f, 0.02f, 1f, true, false),
                new("Ruins Citadel", MapLayer.BackgroundDecals, "Textures/bg/ancient-ruins/02-citadel.png", 0.2f, 0.1f, 1f, true, false),
                new("Ruins Pillars", MapLayer.BackgroundDecals, "Textures/bg/ancient-ruins/03-pillars.png", 0.5f, 0.25f, 1f, true, false),
                new("Ruins Dust (FG)", MapLayer.ForegroundDecals, "Textures/bg/ancient-ruins/04-dust-fg.png", 1.2f, 1.05f, 0.8f, true, true)
            ]),
            new("ice-cavern", ParseColor("#749DA4"),
            [
                new("Ice Aurora", MapLayer.BackgroundDecals, "Textures/bg/ice-cavern/01-backdrop.png", 0.05f, 0.02f, 1f, true, false),
                new("Ice Glacier", MapLayer.BackgroundDecals, "Textures/bg/ice-cavern/02-glacier.png", 0.22f, 0.12f, 1f, true, false),
                new("Ice Crystals", MapLayer.BackgroundDecals, "Textures/bg/ice-cavern/03-crystals.png", 0.5f, 0.25f, 1f, true, false),
                new("Ice Snow (FG)", MapLayer.ForegroundDecals, "Textures/bg/ice-cavern/04-snow-fg.png", 1.2f, 1.1f, 0.85f, true, true)
            ]),
            new("volcanic", ParseColor("#B9643E"),
            [
                new("Volcanic Glow", MapLayer.BackgroundDecals, "Textures/bg/volcanic/01-sky.png", 0.05f, 0.02f, 1f, true, false),
                new("Volcanic Caldera", MapLayer.BackgroundDecals, "Textures/bg/volcanic/02-caldera.png", 0.2f, 0.1f, 1f, true, false),
                new("Volcanic Basalt", MapLayer.BackgroundDecals, "Textures/bg/volcanic/03-basalt.png", 0.5f, 0.25f, 1f, true, false),
                new("Volcanic Embers (FG)", MapLayer.ForegroundDecals, "Textures/bg/volcanic/04-embers-fg.png", 1.25f, 1.1f, 0.9f, true, true)
            ]),
            new("rock", ParseColor("#827661"),
            [
                new("Cavern Depth", MapLayer.BackgroundDecals, "Textures/bg/rock/01-cavern.png", 0.05f, 0.02f, 1f, true, false),
                new("Cavern Ridges", MapLayer.BackgroundDecals, "Textures/bg/rock/02-ridges.png", 0.25f, 0.15f, 1f, true, false),
                new("Cavern Pillars", MapLayer.BackgroundDecals, "Textures/bg/rock/03-pillars.png", 0.55f, 0.3f, 1f, true, false)
            ])
        ];

        private static readonly Dictionary<string, Preset> ById = AllPresets.ToDictionary(p => p.Id, StringComparer.Ordinal);

        public static IReadOnlyList<Preset> All => AllPresets;

        public static bool TryGet(string id, out Preset preset) => ById.TryGetValue(id ?? "", out preset);

        public static bool IsSafeRoomFilterName(string name)
        {
            if (string.IsNullOrWhiteSpace(name)) return false;
            if (name != name.Trim()) return false;
            if (name[0] == '!') return false;
            return !name.Contains(',') && !name.Contains('*') && !name.Contains('?');
        }

        public static string ResolveThemeId(MapRoom room, IReadOnlyDictionary<string, TerrainTileSet> materials)
        {
            if (room == null) return "rock";
            if (materials != null && room.foreground != null && room.foreground.Count > 0)
            {
                string dominant = room.foreground
                    .Where(c => c.material != MapTilemapGenerator.Ladder && c.material != MapTilemapGenerator.Floor && materials.ContainsKey(c.material))
                    .GroupBy(c => c.material).OrderByDescending(g => g.Count()).Select(g => g.Key).FirstOrDefault();
                if (dominant != null && materials.TryGetValue(dominant, out var tileSet))
                {
                    if (TryMapThemeId(tileSet.ThemeId, out string mapped)) return mapped;
                    if (tileSet.HasTheme) return NearestByColor(tileSet.ThemeColor);
                }
            }
            string theme = room.properties?.Find(p => p.key == MapRoomTheme.ThemeProperty)?.value;
            if (TryMapThemeId(theme, out string roomMapped)) return roomMapped;
            if (materials != null && !string.IsNullOrEmpty(theme))
            {
                var matched = materials.Values.FirstOrDefault(m => m.HasTheme && m.ThemeId == theme);
                if (matched != null) return NearestByColor(matched.ThemeColor);
            }
            string region = room.properties?.Find(p => p.key == MapMinimapShape.RegionColorProperty)?.value;
            if (ColorText.TryParseHtmlString(region, out var regionColor)) return NearestByColor(regionColor);
            if (MapRoomTheme.TryGetColor(room, out var themeColor)) return NearestByColor(themeColor);
            return "rock";
        }

        public static void PopulateForMap(MapDocument document, IReadOnlyDictionary<string, TerrainTileSet> materials)
        {
            if (document == null) throw new ArgumentNullException(nameof(document));
            document.stylegrounds.Clear();
            if (document.rooms == null || document.rooms.Count == 0) return;

            var groups = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            foreach (var room in document.rooms)
            {
                string presetId = ResolveThemeId(room, materials);
                if (!groups.TryGetValue(presetId, out var list)) groups[presetId] = list = new List<string>();
                if (IsSafeRoomFilterName(room.name) && !list.Contains(room.name, StringComparer.Ordinal))
                    list.Add(room.name);
            }
            var usedIds = CollectUsedIds(document);
            bool singleTheme = groups.Count == 1;
            foreach (var preset in AllPresets)
            {
                if (!groups.TryGetValue(preset.Id, out var names) || names.Count == 0) continue;
                string filter = singleTheme ? "" : string.Join(",", names);
                foreach (var spec in preset.Layers)
                    document.stylegrounds.Add(BuildStyleground(spec, filter, usedIds));
            }
        }

        public static void ApplyForRooms(MapDocument document, IReadOnlyList<MapRoom> rooms, IReadOnlyDictionary<string, TerrainTileSet> materials)
        {
            if (document == null) throw new ArgumentNullException(nameof(document));
            if (rooms == null || rooms.Count == 0) return;

            var roomNames = ValidateTargetRoomNames(rooms);
            if (roomNames.Count == 0) return;

            var byPreset = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            foreach (var room in rooms)
            {
                if (string.IsNullOrWhiteSpace(room.name)) continue;
                string presetId = ResolveThemeId(room, materials);
                if (!byPreset.TryGetValue(presetId, out var list)) byPreset[presetId] = list = new List<string>();
                if (!list.Contains(room.name, StringComparer.Ordinal)) list.Add(room.name);
            }
            DetachRooms(document, new HashSet<string>(roomNames, StringComparer.Ordinal));
            foreach (var preset in AllPresets)
            {
                if (byPreset.TryGetValue(preset.Id, out var names) && names.Count > 0)
                    AttachPreset(document, preset, names);
            }
        }

        public static void ApplyPresetForRooms(MapDocument document, IReadOnlyList<MapRoom> rooms, string presetId)
        {
            if (document == null) throw new ArgumentNullException(nameof(document));
            if (rooms == null || rooms.Count == 0) return;

            Preset preset = null;
            if (!string.IsNullOrWhiteSpace(presetId) && !ById.TryGetValue(presetId.Trim(), out preset))
                throw new ArgumentException("Unknown backdrop preset '" + presetId + "'.");

            var roomNames = ValidateTargetRoomNames(rooms);
            if (roomNames.Count == 0) return;

            DetachRooms(document, new HashSet<string>(roomNames, StringComparer.Ordinal));
            if (preset != null)
                AttachPreset(document, preset, roomNames);
        }

        public static void RenameRoomInFilters(MapDocument document, string oldName, string newName)
        {
            if (document == null || string.IsNullOrEmpty(oldName) || string.IsNullOrEmpty(newName)
                || string.Equals(oldName, newName, StringComparison.Ordinal)) return;
            if (!IsSafeRoomFilterName(oldName) || !IsSafeRoomFilterName(newName)) return;
            if (document.rooms.Any(r => string.Equals(r.name, oldName, StringComparison.Ordinal))) return;
            foreach (var style in document.stylegrounds)
            {
                if (style == null || !MapStylegroundEditing.IsSupported(style)) continue;
                var prop = style.properties.Find(p => p.key == "roomFilter");
                if (prop == null || string.IsNullOrWhiteSpace(prop.value)) continue;
                var tokens = prop.value.Split(',', StringSplitOptions.RemoveEmptyEntries)
                    .Select(t => t.Trim()).Where(t => t.Length > 0).ToList();
                bool changed = false;
                for (int i = 0; i < tokens.Count; i++)
                {
                    if (tokens[i] == oldName) { tokens[i] = newName; changed = true; }
                    else if (tokens[i] == "!" + oldName) { tokens[i] = "!" + newName; changed = true; }
                }
                if (changed) prop.value = string.Join(",", tokens);
            }
        }

        private static List<string> ValidateTargetRoomNames(IReadOnlyList<MapRoom> rooms)
        {
            var names = new List<string>();
            foreach (var room in rooms)
            {
                if (string.IsNullOrWhiteSpace(room?.name)) continue;
                if (!IsSafeRoomFilterName(room.name))
                    throw new InvalidOperationException("Room names containing ',', '*', '?', leading '!', or outer whitespace cannot use per-room backdrop filters.");
                if (!names.Contains(room.name, StringComparer.Ordinal)) names.Add(room.name);
            }
            return names;
        }

        private static void DetachRooms(MapDocument document, HashSet<string> targetNames)
        {
            for (int i = document.stylegrounds.Count - 1; i >= 0; i--)
            {
                var style = document.stylegrounds[i];
                if (style == null || style.type == "group" || !MapStylegroundEditing.IsSupported(style)) continue;
                bool matchesAny = targetNames.Any(name => MapStylegroundEditing.MatchesRoom(document, style.id, name));
                if (!matchesAny) continue;

                var prop = style.properties.Find(p => p.key == "roomFilter");
                string filter = prop?.value ?? "";
                var tokens = filter.Split(',', StringSplitOptions.RemoveEmptyEntries)
                    .Select(t => t.Trim()).Where(t => t.Length > 0).ToList();
                bool plainPositiveList = tokens.Count > 0 && tokens.All(t => !t.StartsWith('!') && !t.Contains('*') && !t.Contains('?'));
                if (plainPositiveList)
                {
                    var remaining = tokens.Where(t => !targetNames.Contains(t)).ToList();
                    if (remaining.Count == 0)
                    {
                        document.stylegrounds.RemoveAt(i);
                    }
                    else
                    {
                        SetProperty(style, "roomFilter", string.Join(",", remaining));
                    }
                }
                else
                {
                    string next = filter;
                    foreach (string name in targetNames)
                    {
                        if (MapStylegroundEditing.MatchesFilter(next, name))
                            next = string.IsNullOrWhiteSpace(next) ? "!" + name : next + ",!" + name;
                    }
                    SetProperty(style, "roomFilter", next);
                    bool anyRoomStillMatches = document.rooms.Count > 0 && document.rooms.Any(r =>
                        MapStylegroundEditing.MatchesRoom(document, style.id, r.name));
                    if (!anyRoomStillMatches && string.IsNullOrEmpty(style.properties.Find(p => p.key == "parentId")?.value))
                        document.stylegrounds.RemoveAt(i);
                }
            }
        }

        private static void AttachPreset(MapDocument document, Preset preset, List<string> roomNames)
        {
            var usedIds = CollectUsedIds(document);
            string joined = string.Join(",", roomNames);
            foreach (var spec in preset.Layers)
            {
                var existing = document.stylegrounds.Find(s => IsReusablePresetLayer(s, spec));
                if (existing != null)
                {
                    var prop = existing.properties.Find(p => p.key == "roomFilter");
                    string currentFilter = prop?.value ?? "";
                    var tokens = currentFilter.Split(',', StringSplitOptions.RemoveEmptyEntries)
                        .Select(t => t.Trim()).Where(t => t.Length > 0).ToList();
                    bool hasNegationsOnly = tokens.Count > 0 && tokens.All(t => t.StartsWith('!'));
                    if (tokens.Count == 0)
                    {
                        continue;
                    }
                    else if (hasNegationsOnly)
                    {
                        foreach (string name in roomNames) tokens.RemoveAll(t => t == "!" + name);
                        SetProperty(existing, "roomFilter", string.Join(",", tokens));
                        continue;
                    }
                    else if (tokens.All(t => !t.StartsWith('!') && !t.Contains('*') && !t.Contains('?')))
                    {
                        foreach (string name in roomNames)
                            if (!tokens.Contains(name, StringComparer.Ordinal)) tokens.Add(name);
                        SetProperty(existing, "roomFilter", string.Join(",", tokens));
                        continue;
                    }
                }
                document.stylegrounds.Add(BuildStyleground(spec, joined, usedIds));
            }
        }

        private static bool IsReusablePresetLayer(MapStyleground style, LayerSpec spec)
        {
            if (style == null || style.type != "parallax" || style.layer != spec.Layer || style.texture != spec.Texture)
                return false;
            if (!string.Equals(style.color, "#FFFFFF", StringComparison.OrdinalIgnoreCase)) return false;
            if (Math.Abs(style.scrollX - spec.ScrollX) > 0.0001f || Math.Abs(style.scrollY - spec.ScrollY) > 0.0001f) return false;
            string parentId = style.properties.Find(p => p.key == "parentId")?.value ?? "";
            if (parentId.Length > 0) return false;
            string visible = style.properties.Find(p => p.key == "visible")?.value ?? "true";
            if (visible.Equals("false", StringComparison.OrdinalIgnoreCase)) return false;
            string filter = style.properties.Find(p => p.key == "roomFilter")?.value ?? "";
            var tokens = filter.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(t => t.Trim()).Where(t => t.Length > 0).ToArray();
            if (tokens.Length == 0) return true;
            if (tokens.All(t => t.StartsWith('!'))) return true;
            return tokens.All(t => !t.StartsWith('!') && !t.Contains('*') && !t.Contains('?'));
        }

        private static MapStyleground BuildStyleground(LayerSpec spec, string roomFilter, HashSet<string> usedIds)
        {
            string slug = new string(spec.Name.ToLowerInvariant().Select(c => char.IsLetterOrDigit(c) ? c : '-').ToArray()).Trim('-');
            if (slug.Length == 0) slug = "backdrop";
            string id = "bg-" + slug;
            int seq = 1;
            while (!usedIds.Add(id)) id = "bg-" + slug + "-" + (++seq).ToString(CultureInfo.InvariantCulture);
            return new MapStyleground
            {
                id = id,
                name = spec.Name,
                type = "parallax",
                layer = spec.Layer,
                texture = spec.Texture,
                color = "#FFFFFF",
                scrollX = spec.ScrollX,
                scrollY = spec.ScrollY,
                properties =
                [
                    new MapProperty { key = "parentId", value = "" },
                    new MapProperty { key = "x", value = "0" },
                    new MapProperty { key = "y", value = "0" },
                    new MapProperty { key = "speedX", value = "0" },
                    new MapProperty { key = "speedY", value = "0" },
                    new MapProperty { key = "loopX", value = spec.LoopX ? "true" : "false" },
                    new MapProperty { key = "loopY", value = spec.LoopY ? "true" : "false" },
                    new MapProperty { key = "flipX", value = "false" },
                    new MapProperty { key = "flipY", value = "false" },
                    new MapProperty { key = "alpha", value = spec.Alpha.ToString("R", CultureInfo.InvariantCulture) },
                    new MapProperty { key = "roomFilter", value = roomFilter ?? "" },
                    new MapProperty { key = "visible", value = "true" }
                ]
            };
        }

        private static void SetProperty(MapStyleground style, string key, string value)
        {
            var prop = style.properties.Find(p => p.key == key);
            if (prop != null) prop.value = value;
            else style.properties.Add(new MapProperty { key = key, value = value });
        }

        private static HashSet<string> CollectUsedIds(MapDocument document)
        {
            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (var r in document.rooms)
            {
                ids.Add(r.id);
                foreach (var o in r.objects) ids.Add(o.id);
            }
            foreach (var g in document.layerGroups) ids.Add(g.id);
            foreach (var s in document.stylegrounds) ids.Add(s.id);
            return ids;
        }

        private static bool TryMapThemeId(string themeId, out string presetId)
        {
            presetId = themeId switch
            {
                "biome-grassland" or "grassland" => "grassland",
                "biome-ancient-ruins" or "ancient-ruins" => "ancient-ruins",
                "biome-ice-cavern" or "ice-cavern" => "ice-cavern",
                "biome-volcanic" or "volcanic" => "volcanic",
                "biome-rock" or "rock" => "rock",
                _ => null
            };
            return presetId != null;
        }

        private static string NearestByColor(Color color)
        {
            Preset best = AllPresets[0];
            float bestDist = float.MaxValue;
            foreach (var preset in AllPresets)
            {
                float dr = color.r - preset.AnchorColor.r;
                float dg = color.g - preset.AnchorColor.g;
                float db = color.b - preset.AnchorColor.b;
                float dist = dr * dr + dg * dg + db * db;
                if (dist < bestDist)
                {
                    bestDist = dist;
                    best = preset;
                }
            }
            return best.Id;
        }

        private static Color ParseColor(string hex) => ColorText.TryParseHtmlString(hex, out var c) ? c : new Color(0.5f, 0.5f, 0.5f, 1f);
    }
}
