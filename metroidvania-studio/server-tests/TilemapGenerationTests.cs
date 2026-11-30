using MetroidvaniaStudio;
using MetroidvaniaStudio.Primitives;

internal static class TilemapGenerationTests
{
    public static void Layouts()
    {
        var materials = new Dictionary<string, TerrainTileSet>(StringComparer.Ordinal);
        foreach (var (id, color) in new[] { ("biome-rock", "#827661"), ("biome-ice-cavern", "#749da4"),
            ("biome-ancient-ruins", "#aa5533"), (MapTilemapGenerator.Ladder, ""), (MapTilemapGenerator.Floor, "") })
        {
            var brush = new TerrainTileSet { AssetId = id };
            if (ColorText.TryParseHtmlString(color, out var tint)) brush.SetTheme(id, tint);
            materials.Add(id, brush);
        }
        MapDocument Generate(string level, string theme = "auto", int count = 64, string[]? chips = null, int seed = 42, bool slopes = true)
        {
            var doc = new MapDocument { rooms = MapMinimapGenerator.Generate(count, chips ?? MapMinimapChips.ById.Keys.ToArray(),
                ["#827661", "#749da4"], false, seed) };
            MapTilemapGenerator.Fill(doc, materials, theme, level, seed, slopes);
            return doc;
        }
        var map = Generate("progressive");
        string snapshot = MapDocumentStore.Serialize(map);
        if (snapshot != MapDocumentStore.Serialize(Generate("progressive"))) throw new Exception("Tile generation changed for identical settings.");
        var levels = new HashSet<string>();
        foreach (var room in map.rooms)
        {
            levels.Add(room.properties.Single(p => p.key == MapTilemapGenerator.DifficultyProperty).value);
            string region = room.properties.Single(p => p.key == MapMinimapShape.RegionColorProperty).value;
            string expected = region == "#827661" ? "biome-rock" : "biome-ice-cavern";
            if (!room.foreground.Any(c => c.material == expected) || room.foreground.Any(c => c.material != expected
                && c.material != MapTilemapGenerator.Ladder && c.material != MapTilemapGenerator.Floor)) throw new Exception("Wrong region terrain.");
        }
        if (levels.Count != 3) throw new Exception("Expected increasing difficulty along the route.");
        CheckPlayMarkers(map);
        var easy = Generate("easy", "biome-rock");
        var hard = Generate("hard", "biome-rock");
        int LadderCount(MapDocument doc) => doc.rooms.Sum(r => r.foreground.Count(c => c.material == MapTilemapGenerator.Ladder));
        if (LadderCount(easy) <= LadderCount(hard)) throw new Exception("Hard shafts should trade some climbs for jumps.");
        CheckPassages(map);
        var flat = Generate("progressive", slopes: false);
        CheckGroundSlopes(map, flat);
        var redraw = map.Clone();
        var selection = redraw.rooms.Where((_, i) => i % 3 != 0).Select(r => r.id).ToHashSet();
        MapTilemapGenerator.RandomizeSelected(redraw, selection, materials, 371);
        CheckPassages(redraw);
        CheckPlayMarkers(redraw);
        foreach (var original in map.rooms)
        {
            var result = redraw.rooms.Single(r => r.id == original.id);
            if (!selection.Contains(original.id) && MapJson.ToJson(original) != MapJson.ToJson(result))
                throw new Exception("Randomization changed an unselected room.");
            result.foreground = original.foreground;
            if (MapJson.ToJson(original) != MapJson.ToJson(result)) throw new Exception("Randomization changed room metadata or portals.");
        }
        var shaftMap = Generate("normal", count: 16, chips: ["16x32"]);
        var shaftIds = shaftMap.rooms.Select(r => r.id).ToHashSet();
        foreach (int count in new[] { 0, 2 })
        {
            var custom = shaftMap.Clone();
            if (!MapTilemapGenerator.RandomizeSelected(custom, shaftIds, materials, 371, count))
                throw new Exception($"A shaft should support {count} ladder runs.");
            foreach (var room in custom.rooms)
            {
                var rungs = room.foreground.Where(c => c.material == MapTilemapGenerator.Ladder).Select(c => (c.x, c.y)).ToHashSet();
                if (rungs.Count(p => !rungs.Contains((p.x, p.y - 1))) != count)
                    throw new Exception($"Expected exactly {count} ladder runs in room {room.id}.");
            }
            CheckPassages(custom);
        }
        var randomLadders = shaftMap.Clone();
        MapTilemapGenerator.RandomizeSelected(randomLadders, shaftIds, materials, -17);
        var overLimit = shaftMap.Clone();
        if (MapTilemapGenerator.RandomizeSelected(overLimit, shaftIds, materials, -17, int.MaxValue) ||
            MapDocumentStore.Serialize(overLimit) != MapDocumentStore.Serialize(randomLadders))
            throw new Exception("An impossible ladder count must use the random layout for the whole selection.");
        CheckPassages(hard);
        CheckPassages(Generate("normal", count: 32, seed: -17));
        CheckPassages(Generate("easy", count: 32, chips: ["8x8", "8x96", "96x8"], seed: 7));
        var corridors = Generate("normal", count: 40, chips: ["32x16"]);
        if (!corridors.rooms.Any(r => r.foreground.All(c => c.material != MapTilemapGenerator.Ladder)))
            throw new Exception("Expected passages that can be crossed entirely on foot.");
        var galleryWorld = Generate("normal", count: 48, chips: ["40x24"], seed: 37);
        CheckPassages(galleryWorld);
        if (!galleryWorld.rooms.Any(HasGallery))
            throw new Exception("The wide-room palette should include raised galleries with a separate lower route.");
        MapDocumentStore.Serialize(Generate("easy", "biome-rock", 1024, ["64x64"]));
        MapDocumentStore.Serialize(Generate("progressive", "biome-ancient-ruins", 1024, ["64x64"]));
        var singleRoom = new MapDocument { rooms = MapMinimapGenerator.Generate(1, ["8x8"], ["#827661"], false, 12) };
        MapTilemapGenerator.Fill(singleRoom, materials, "auto", "normal", 12);
        CheckPlayMarkers(singleRoom);
    }

    private static void CheckGroundSlopes(MapDocument map, MapDocument flat)
    {
        var directions = new HashSet<TileShape>();
        foreach (var room in map.rooms)
        {
            var cells = room.foreground.ToDictionary(c => (c.x, c.y));
            foreach (var cell in room.foreground.Where(c => c.shape != TileShape.Solid))
            {
                int uphill = cell.shape == TileShape.BottomRight ? 1 : -1;
                var higher = cells.GetValueOrDefault((cell.x + uphill, cell.y));
                var lower = cells.GetValueOrDefault((cell.x - uphill, cell.y - 1));
                var support = cells.GetValueOrDefault((cell.x, cell.y - 1));
                if (cell.shape is not (TileShape.BottomLeft or TileShape.BottomRight) ||
                    higher?.material != cell.material || lower?.material != cell.material || support?.material != cell.material ||
                    cells.ContainsKey((cell.x, cell.y + 1)))
                    throw new Exception("A generated ramp must join the same terrain on both sides and have headroom.");
                directions.Add(cell.shape);
            }
        }
        if (directions.Count != 2) throw new Exception("Expected rising and falling ramps.");
        if (flat.rooms.SelectMany(r => r.foreground).Any(c => c.shape != TileShape.Solid))
            throw new Exception("Turning slopes off must retain square tiles.");
        var squared = map.Clone();
        foreach (var cell in squared.rooms.SelectMany(r => r.foreground)) cell.shape = TileShape.Solid;
        if (MapDocumentStore.Serialize(squared) != MapDocumentStore.Serialize(flat))
            throw new Exception("The slope option must preserve terrain positions, traversal tiles, objects and room layout.");
    }

    private static void CheckPlayMarkers(MapDocument map)
    {
        foreach (var room in map.rooms)
        {
            var markers = room.objects.Where(o => o.definition is "Spawn" or "Respawn").ToArray();
            if (markers.Count(o => o.definition == "Spawn") != (room == map.rooms[0] ? 1 : 0) ||
                markers.Count(o => o.definition == "Respawn") != 1 ||
                markers.Select(o => (o.x, o.y)).Distinct().Count() != markers.Length)
                throw new Exception("Expected a distinct start marker in the first room and one checkpoint per room.");
            foreach (var marker in markers)
            {
                int x = (int)marker.x, y = (int)marker.y;
                string? Material(int row) => room.GetCell(MapLayer.ForegroundTiles, x, row)?.material;
                bool Clear(int row) => Material(row) is null or MapTilemapGenerator.Ladder or MapTilemapGenerator.Floor;
                if (!room.Contains(x, y) || !room.Contains(x, y + 1) || !Clear(y) || !Clear(y + 1) ||
                    Material(y - 1) is null or MapTilemapGenerator.Ladder)
                    throw new Exception("A play marker is blocked or has no landing.");
            }
        }
    }

    private static bool HasGallery(MapRoom room)
    {
        var cells = room.foreground.ToDictionary(c => (c.x, c.y));
        const int inset = 8;
        int right = room.width - 1 - inset;
        bool Climb(int x, int y) => cells.GetValueOrDefault((x, y))?.material == MapTilemapGenerator.Ladder;
        for (int y = 4; y < room.height - 4; y++)
            if (Climb(inset, y) && Climb(right, y) && Enumerable.Range(inset + 2, right - inset - 3)
                .All(x => cells.ContainsKey((x, y - 1)) && !cells.ContainsKey((x, y - 3)))) return true;
        return false;
    }

    private static void CheckPassages(MapDocument doc)
    {
        var exits = doc.rooms.ToDictionary(r => r.id, r => new List<(int X, int Y)>());
        var rooms = doc.rooms.ToDictionary(r => r.id);
        foreach (var edge in MiniMapGeometry.GetConnections(doc))
        {
            var pair = new List<MapObject>(2);
            foreach (string id in new[] { edge.RoomAId, edge.RoomBId })
            {
                var r = rooms[id];
                int mid = (int)((edge.Start + edge.End) / 2);
                var (x, y) = edge.Vertical
                    ? (Math.Clamp((int)edge.Coordinate - r.x, 0, r.width - 1), mid - r.y)
                    : (mid - r.x, Math.Clamp((int)edge.Coordinate - r.y, 0, r.height - 1));
                exits[id].Add((x, y));
                var portal = r.objects.Single(o => o.definition == "Portal" && o.x == x && o.y == y);
                if (portal.layer != MapLayer.Entities || portal.width != (edge.Vertical ? 1 : 2)
                    || portal.height != (edge.Vertical ? 3 : 1)) throw new Exception("Portal does not cover the entrance in " + id);
                pair.Add(portal);
            }
            for (int i = 0; i < pair.Count; i++)
                if (pair[i].properties.Single(p => p.key == MapTilemapGenerator.PortalTargetProperty).value != pair[1 - i].id)
                    throw new Exception("A generated portal must link back to its matching entrance.");
        }
        foreach (var room in doc.rooms)
        {
            var cells = room.foreground.ToDictionary(c => (c.x, c.y), c => c.material);
            string? At(int x, int y) => cells.GetValueOrDefault((x, y));
            bool Space(int x, int y) => At(x,y) is null or MapTilemapGenerator.Floor or MapTilemapGenerator.Ladder;
            var portalObjects = room.objects.Where(o => o.definition == "Portal").ToArray();
            if (portalObjects.Length != exits[room.id].Count) throw new Exception("Unexpected portal in " + room.id);
            foreach (var portal in portalObjects)
                for (int y = (int)portal.y; y < portal.y + portal.height; y++)
                    for (int x = (int)portal.x; x < portal.x + portal.width; x++)
                        if (!room.Contains(x,y) || !Space(x,y)) throw new Exception("Portal overlaps a wall in " + room.id);
            bool Fits(int x, int y) => room.Contains(x,y) && Space(x,y) && Space(x,y+1);
            var portals = exits[room.id].Distinct().ToArray();
            // A character crossing a bottom socket arrives mid-jump from the room below.
            bool Supported(int x, int y) => At(x,y) == MapTilemapGenerator.Ladder || At(x,y-1) != null ||
                (y == 0 && portals.Any(p => p.Y == 0 && (p.X == x || p.X + 1 == x)));
            bool Socket(int x, int y) => portals.Any(p =>
                (p.X == 0 || p.X == room.width-1) ? x == p.X && y >= p.Y && y < p.Y + 3
                : y == p.Y && x >= p.X && x <= p.X + 1);
            bool FitsJump(int x, int y) => Fits(x, y) || (y >= room.height && Socket(x, room.height - 1));
            for (int x = 0; x < room.width; x++)
                foreach (int y in new[] {0,room.height-1})
                    if (Space(x,y) && !Socket(x,y)) throw new Exception("Unexpected vertical exit in " + room.id);
            for (int y = 0; y < room.height; y++)
                foreach (int x in new[] {0,room.width-1})
                    if (Space(x,y) && !Socket(x,y)) throw new Exception("Unexpected side exit in " + room.id);
            foreach (var start in portals)
            {
                var reached = new HashSet<(int X,int Y)> { start };
                var queue = new Queue<(int X,int Y)>(reached);
                while (queue.TryDequeue(out var p) && !portals.All(reached.Contains))
                {
                    var (x,y) = p;
                    void Visit(int nx,int ny)
                    {
                        if (Fits(nx,ny) && reached.Add((nx,ny))) queue.Enqueue((nx,ny));
                    }
                    Visit(x,y-1);
                    if (At(x,y) == MapTilemapGenerator.Ladder || At(x,y+1) == MapTilemapGenerator.Ladder) Visit(x,y+1);
                    if (!Supported(x,y)) continue;
                    foreach (int step in new[] { -1,1 })
                    {
                        Visit(x+step,y);
                        if (!Space(x+step,y) && Fits(x,y+1)) Visit(x+step,y+1);
                    }
                    foreach (var jump in Jumps)
                    {
                        var end = jump[^1];
                        if (reached.Contains((x+end.X,y+end.Y)) || !Supported(x+end.X,y+end.Y)) continue;
                        if (jump.All(t => FitsJump(x+t.X,y+t.Y))) Visit(x+end.X,y+end.Y);
                    }
                }
                var missed = portals.Where(p => !Fits(p.X,p.Y) || !reached.Contains(p)).ToArray();
                if (missed.Length == 0) continue;
                var picture = Enumerable.Range(0, room.height).Reverse().Select(y => new string(Enumerable.Range(0,room.width)
                    .Select(x => portals.Contains((x,y)) ? 'D' : At(x,y) switch { MapTilemapGenerator.Ladder => 'H',
                        MapTilemapGenerator.Floor => '=', null => reached.Contains((x,y)) ? '.' : ' ', _ => '#' }).ToArray()));
                throw new Exception($"Unreachable passage in {room.id}, from {start} to {string.Join(" ", missed)}\n" + string.Join("\n",picture));
            }
        }
    }
    // Sample the full arc of a two-tile-tall actor, including overhead clearance.
    private static readonly (int X,int Y)[][] Jumps = (
        from dx in Enumerable.Range(-3,7)
        from dy in Enumerable.Range(-1,4)
        where dx != 0 || dy > 0
        select Enumerable.Range(1,12).Select(i => {
            double t = i / 12.0;
            return ((int)Math.Round(dx*t), (int)Math.Floor(dy*t + 8*t*(1-t) + 0.001));
        }).ToArray()).ToArray();
}
