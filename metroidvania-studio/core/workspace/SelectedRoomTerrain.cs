using System;
using System.Collections.Generic;
using System.Linq;
using MetroidvaniaStudio.Primitives;

namespace MetroidvaniaStudio;

public static partial class MapTilemapGenerator
{
    /// <returns>Whether the requested ladder count fit every selected room.</returns>
    public static bool RandomizeSelected(MapDocument map, IReadOnlySet<string> selected,
        IReadOnlyDictionary<string, TerrainTileSet> materials, int seed, int? ladderCount = null, bool? useSlopes = null,
        bool generateBackgrounds = false)
    {
        if (ladderCount < 0) throw new ArgumentException("@roomRandomizeInvalidLadderCount");
        var targets = map.rooms.Where(room => selected.Contains(room.id)).ToArray();
        if (targets.Length == 0) throw new InvalidOperationException("@roomRandomizeNeedSelection");
        if (targets.Any(room => room.locked || !room.visible)) throw new InvalidOperationException("@roomRandomizeProtected");
        if (!materials.ContainsKey(Ladder) || !materials.ContainsKey(Floor)) throw new ArgumentException("@generationMissingChips");
        var palettes = materials.Values.Where(m => m.AssetId != Ladder && m.AssetId != Floor)
            .OrderBy(m => m.AssetId, StringComparer.Ordinal).ToArray();
        if (palettes.Length == 0) throw new ArgumentException("@generationMissingTheme");

        var rooms = map.rooms.ToDictionary(room => room.id);
        var entrances = new Dictionary<string, RoomEntrances>();
        RoomEntrances GetEntrances(string id)
        {
            if (!entrances.TryGetValue(id, out var result)) entrances[id] = result = new RoomEntrances(rooms[id]);
            return result;
        }
        // Read both sides before replacing any tiles, including unselected neighbors.
        foreach (var edge in MiniMapGeometry.GetConnections(map))
            if ((selected.Contains(edge.RoomAId) || selected.Contains(edge.RoomBId)) &&
                (rooms[edge.RoomAId].foreground.Count == 0 || rooms[edge.RoomBId].foreground.Count == 0))
                RoomEntrances.Connect(GetEntrances(edge.RoomAId), GetEntrances(edge.RoomBId), edge);

        var groupIndex = new MapLayerGroupIndex(map);
        var protectedGroups = map.layerGroups.Where(g => g.layer == MapLayer.ForegroundTiles)
            .Where(g => groupIndex.Access(g.id, "") is { Locked: true } or { Visible: false }).Select(g => g.id).ToHashSet();
        var random = new MapMinimapGenerator.LayoutRandom(seed);
        bool generateSlopes = useSlopes ?? (map.properties.Find(p => p.key == SlopesProperty)?.value != "false");
        var adjusted = new List<(MapRoom Room, List<MapCell> Foreground)>();
        bool fits = true;
        foreach (var room in targets)
        {
            var openings = GetEntrances(room.id);
            var terrain = PickTerrain(room, palettes, materials);
            int tier = room.properties.Find(p => p.key == DifficultyProperty)?.value switch { "easy" => 0, "hard" => 2, _ => 1 };
            var previous = room.foreground;
            room.foreground = new List<MapCell>();
            var roomRandom = new MapMinimapGenerator.LayoutRandom(random.Next(int.MaxValue));
            if (room.width >= 8 && room.height >= 8)
                new RoomTerrainLayout(room.width, room.height, openings.Doors(), terrain.ThemeId, tier, roomRandom)
                    .Paint(room, terrain.AssetId, map.rooms.Count, generateSlopes);
            else
                openings.PaintNarrowRoom(roomRandom, terrain.AssetId);
            openings.Finish(terrain.AssetId, previous, protectedGroups);
            if (ladderCount is int count && fits)
            {
                var foreground = AdjustLadderCount(room, count, protectedGroups, roomRandom);
                fits = foreground != null;
                if (fits) adjusted.Add((room, foreground));
                else adjusted.Clear();
            }
        }
        // If any room cannot fit the request, use the generated layouts for the entire selection.
        foreach (var (room, foreground) in adjusted) room.foreground = foreground;
        if (generateBackgrounds)
            MapStylegroundPresets.ApplyForRooms(map, targets, materials);
        return fits;
    }

    private readonly record struct LadderRun(int X, int Bottom, int Top, bool Protected)
    {
        internal int Length => Top - Bottom + 1;
    }

    private static List<MapCell> AdjustLadderCount(MapRoom room, int count, HashSet<string> protectedGroups,
        MapMinimapGenerator.LayoutRandom random)
    {
        var cells = room.foreground.ToDictionary(cell => (cell.x, cell.y));
        var runs = new List<LadderRun>();
        foreach (var column in room.foreground.Where(cell => cell.material == Ladder).GroupBy(cell => cell.x))
        {
            int bottom = -1, top = -1;
            bool locked = false;
            foreach (var cell in column.OrderBy(cell => cell.y))
            {
                if (bottom < 0 || cell.y > top + 1)
                {
                    if (bottom >= 0) runs.Add(new LadderRun(column.Key, bottom, top, locked));
                    bottom = cell.y;
                    locked = false;
                }
                top = cell.y;
                locked |= protectedGroups.Contains(cell.groupId);
            }
            runs.Add(new LadderRun(column.Key, bottom, top, locked));
        }
        if (count < runs.Count(run => run.Protected) || count > runs.Count + Math.Max(0, room.width - 2)) return null;
        if (count == runs.Count) return room.foreground;
        if (count < runs.Count)
        {
            foreach (var run in runs.OrderByDescending(run => run.Protected).ThenByDescending(run => run.Length).Skip(count))
            {
                // One-way ledges two tiles apart let the player ascend or drop through
                // the old climbing lane. Keep the top of the run clear for its landing.
                for (int y = run.Bottom; y <= run.Top; y++) cells.Remove((run.X, y));
                for (int y = run.Top - 1; y >= run.Bottom; y -= 2)
                    cells[(run.X, y)] = new MapCell { x = run.X, y = y, material = Floor };
            }
            return cells.Values.ToList();
        }

        int remaining = count - runs.Count;
        var occupiedColumns = runs.Select(run => run.X).ToHashSet();
        var columns = Enumerable.Range(1, Math.Max(0, room.width - 2)).Where(x => !occupiedColumns.Contains(x)).ToArray();
        random.Shuffle(columns);
        foreach (int x in columns)
        {
            for (int y = 1; y < room.height - 2; y++)
            {
                // Start at a surface, with room for a two-tile actor. Leave the
                // original collision and openings in place.
                if (!cells.ContainsKey((x, y - 1)) || cells.ContainsKey((x, y)) || cells.ContainsKey((x, y + 1))) continue;
                for (int rung = y; rung < Math.Min(room.height - 1, y + 5) && !cells.ContainsKey((x, rung)); rung++)
                    cells[(x, rung)] = new MapCell { x = x, y = rung, material = Ladder };
                if (--remaining == 0) return cells.Values.ToList();
                break;
            }
        }
        return null;
    }

    private static TerrainTileSet PickTerrain(MapRoom room, TerrainTileSet[] palettes, IReadOnlyDictionary<string, TerrainTileSet> materials)
    {
        string dominant = room.foreground.Where(c => c.material != Ladder && c.material != Floor && materials.ContainsKey(c.material))
            .GroupBy(c => c.material).OrderByDescending(g => g.Count()).Select(g => g.Key).FirstOrDefault();
        if (dominant != null) return materials[dominant];
        string theme = room.properties.Find(p => p.key == MapRoomTheme.ThemeProperty)?.value;
        var themed = palettes.FirstOrDefault(m => m.HasTheme && m.ThemeId == theme);
        if (themed != null) return themed;
        var biomes = palettes.Where(m => m.HasTheme && m.AssetId.StartsWith("biome-", StringComparison.Ordinal)).ToArray();
        string region = room.properties.Find(p => p.key == MapMinimapShape.RegionColorProperty)?.value;
        if (biomes.Length > 0 && (ColorText.TryParseHtmlString(region, out var color) || MapRoomTheme.TryGetColor(room, out color)))
            return biomes.MinBy(m => Distance(color, m.ThemeColor));
        return palettes.FirstOrDefault(m => m.AssetId == "biome-rock") ?? palettes[0];
    }

    private sealed class RoomEntrances
    {
        private enum Side { Left, Right, Bottom, Top }
        private readonly MapRoom room;
        private readonly bool[][] open;
        private readonly RectInt[] portals;
        private readonly bool painted;

        internal RoomEntrances(MapRoom room)
        {
            this.room = room;
            painted = room.foreground.Count > 0;
            open = [new bool[room.height], new bool[room.height], new bool[room.width], new bool[room.width]];
            if (painted) foreach (var edge in open) Array.Fill(edge, true);
            foreach (var cell in room.foreground)
                if (cell.material is not (Ladder or Floor)) MarkBoundary(cell.x, cell.y, false);
            int Clip(double value, int limit) => (int)Math.Clamp(value, 0, limit);
            portals = room.objects.Where(o => o.definition.Equals("Portal", StringComparison.OrdinalIgnoreCase)).Select(o =>
            {
                var bounds = MapObjectEditing.Bounds(o);
                int x = Clip(Math.Floor(bounds.xMin), room.width), y = Clip(Math.Floor(bounds.yMin), room.height);
                return new RectInt(x, y, Clip(Math.Ceiling(bounds.xMax), room.width) - x,
                    Clip(Math.Ceiling(bounds.yMax), room.height) - y);
            }).Where(r => r.width > 0 && r.height > 0).Distinct().ToArray();
            foreach (var portal in portals)
            {
                if (portal.x == 0) Array.Fill(open[(int)Side.Left], true, portal.y, portal.height);
                if (portal.xMax == room.width) Array.Fill(open[(int)Side.Right], true, portal.y, portal.height);
                if (portal.y == 0) Array.Fill(open[(int)Side.Bottom], true, portal.x, portal.width);
                if (portal.yMax == room.height) Array.Fill(open[(int)Side.Top], true, portal.x, portal.width);
            }
        }

        private void MarkBoundary(int x, int y, bool value)
        {
            if (x == 0) open[(int)Side.Left][y] = value;
            if (x == room.width - 1) open[(int)Side.Right][y] = value;
            if (y == 0) open[(int)Side.Bottom][x] = value;
            if (y == room.height - 1) open[(int)Side.Top][x] = value;
        }

        internal static void Connect(RoomEntrances a, RoomEntrances b, MiniMapConnection edge)
        {
            (bool[] cells, int start) Span(RoomEntrances e) => edge.Vertical
                ? (e.open[(int)(edge.Coordinate == e.room.x ? Side.Left : Side.Right)], (int)edge.Start - e.room.y)
                : (e.open[(int)(edge.Coordinate == e.room.y ? Side.Bottom : Side.Top)], (int)edge.Start - e.room.x);
            var (left, i) = Span(a);
            var (right, j) = Span(b);
            int length = (int)(edge.End - edge.Start);
            bool definedA = a.painted || left.AsSpan(i, length).Contains(true);
            bool definedB = b.painted || right.AsSpan(j, length).Contains(true);
            // An empty room can already have an authored portal. Its size wins over an open neighboring wall.
            if (definedA && definedB && (a.painted || b.painted)) return;
            int size = Math.Min(length, edge.Vertical ? Door.Headroom : 2);
            int start = Math.Min(length / 2, length - size);
            for (int k = 0; k < length; k++)
            {
                bool passable = definedA || definedB ? left[i+k] || right[j+k] : k >= start && k < start + size;
                if (!a.painted) left[i+k] = passable;
                if (!b.painted) right[j+k] = passable;
            }
        }

        private (int x, int y) Point(Side side, int offset) => side switch {
            Side.Left => (0, offset), Side.Right => (room.width - 1, offset),
            Side.Bottom => (offset, 0), _ => (offset, room.height - 1) };

        internal List<Door> Doors()
        {
            var doors = new List<Door>();
            foreach (Side side in Enum.GetValues<Side>())
            {
                var edge = open[(int)side];
                for (int i = 0; i < edge.Length;)
                {
                    if (!edge[i]) { i++; continue; }
                    int start = i++;
                    while (i < edge.Length && edge[i]) i++;
                    bool vertical = side is Side.Left or Side.Right;
                    int anchor = vertical ? start : Math.Clamp(start + (i - start - 1) / 2, 0, Math.Max(0, room.width - 2));
                    var (x, y) = Point(side, anchor);
                    doors.Add(new Door(x, y, vertical));
                }
            }
            return doors;
        }

        internal void PaintNarrowRoom(MapMinimapGenerator.LayoutRandom random, string material)
        {
            // Hand-sized rooms can be thinner than the generator's cavern and jump templates.
            var doors = Doors();
            var climbs = doors.Where(d => !d.Side).Select(d => d.X).ToHashSet();
            climbs.Add(room.width > 2 ? 1 + random.Next(room.width - 2) : 0);
            var landings = doors.Where(d => d.Side && d.Y > 0).Select(d => d.Y - 1).ToHashSet();
            for (int y = 2; y < room.height - 2; y += 2 + random.Next(3))
                landings.Add(y);
            for (int y = 0; y < room.height; y++)
                for (int x = 0; x < room.width; x++)
                {
                    string tile = null;
                    if (climbs.Contains(x)) tile = Ladder;
                    else if (landings.Contains(y)) tile = Floor;
                    else if (y == 1 && room.height >= 5 && random.Next(3) == 0) tile = material;
                    if (tile != null) room.foreground.Add(new MapCell { x = x, y = y, material = tile });
                }
        }

        internal void Finish(string material, List<MapCell> previous, HashSet<string> protectedGroups)
        {
            var cells = room.foreground.ToDictionary(c => (c.x, c.y));
            var openings = new HashSet<(int, int)>();
            foreach (Side side in Enum.GetValues<Side>())
            {
                var edge = open[(int)side];
                for (int i = 0; i < edge.Length; i++)
                {
                    var p = Point(side, i);
                    // A one- or two-tile-wide shaft has no space for two walls and a climbing lane.
                    bool thinLane = !painted && ((room.width <= 2 && p.y > 0 && p.y < room.height - 1 && p.x == 0) ||
                        (room.height <= 2 && p.x > 0 && p.x < room.width - 1));
                    if (edge[i] || thinLane) openings.Add(p);
                    else cells[p] = new MapCell { x = p.x, y = p.y, material = material };
                }
            }
            void ClearSolid((int, int) p)
            {
                if (cells.TryGetValue(p, out var tile) && tile.material is not (Ladder or Floor)) cells.Remove(p);
            }
            foreach (var p in openings) ClearSolid(p);
            if (portals.Length > 0)
            {
                // Sweep overlapping rectangles once per tile, even for imported maps with many large portals.
                var coverage = new int[room.height + 1, room.width + 1];
                foreach (var portal in portals)
                {
                    coverage[portal.y, portal.x]++;
                    coverage[portal.y, portal.xMax]--;
                    coverage[portal.yMax, portal.x]--;
                    coverage[portal.yMax, portal.xMax]++;
                }
                for (int y = 0; y < room.height; y++)
                    for (int x = 0, inside = 0; x < room.width; x++)
                    {
                        if (y > 0) coverage[y, x] += coverage[y - 1, x];
                        inside += coverage[y, x];
                        if (inside > 0) ClearSolid((x, y));
                    }
            }
            foreach (var cell in previous)
            {
                var p = (cell.x, cell.y);
                bool boundary = cell.x == 0 || cell.x == room.width - 1 || cell.y == 0 || cell.y == room.height - 1;
                if (protectedGroups.Contains(cell.groupId) || (boundary && (!openings.Contains(p) || cell.material is Ladder or Floor)))
                    cells[p] = cell;
            }
            PreservePlayLandings(cells, previous, protectedGroups);
            room.foreground = cells.Values.ToList();
        }

        private void PreservePlayLandings(Dictionary<(int X, int Y), MapCell> cells, List<MapCell> previous, HashSet<string> protectedGroups)
        {
            var markers = room.objects.Where(o => o.definition.Equals("Spawn", StringComparison.OrdinalIgnoreCase)
                || o.definition.Equals("Respawn", StringComparison.OrdinalIgnoreCase)).ToArray();
            if (markers.Length == 0) return;
            var original = previous.ToDictionary(cell => (cell.x, cell.y));
            bool Solid(MapCell cell) => cell?.material is string material && material is not (Ladder or Floor);
            bool HasLanding(MapCell cell) => cell != null && cell.material != Ladder;
            bool Editable(MapCell cell) => cell == null || !protectedGroups.Contains(cell.groupId);
            foreach (var marker in markers)
            {
                int x = (int)marker.x, y = (int)marker.y;
                if (marker.x != x || marker.y != y || marker.width != 1 || x <= 0 || x >= room.width - 1 ||
                    y <= 0 || y >= room.height - 2) continue;
                var baseCell = (x, y - 1);
                var feet = (x, y);
                var head = (x, y + 1);
                // Keep previously clear, supported points usable when rearranging the surrounding terrain.
                if (!HasLanding(original.GetValueOrDefault(baseCell)) ||
                    Solid(original.GetValueOrDefault(feet)) || Solid(original.GetValueOrDefault(head))) continue;
                var landing = cells.GetValueOrDefault(baseCell);
                if (!HasLanding(landing) && Editable(landing))
                    cells[baseCell] = new MapCell { x = x, y = y - 1, material = Floor };
                foreach (var p in new[] { feet, head })
                {
                    var obstacle = cells.GetValueOrDefault(p);
                    if (Solid(obstacle) && Editable(obstacle)) cells.Remove(p);
                }
            }
        }
    }
}
