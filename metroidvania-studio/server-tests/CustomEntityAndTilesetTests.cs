using System.Text.Json;
using MetroidvaniaStudio;
using MetroidvaniaStudio.Server;

internal static class CustomEntityAndTilesetTests
{
    private static void Exec(EditorWorkspace workspace, string id, string body)
    {
        string json = $"{{\"clientId\":\"test-client\",\"commandId\":\"{id}\",\"expectedInstanceId\":\"{workspace.InstanceId}\",\"expectedRevision\":{workspace.Revision},{body}}}";
        workspace.Command(JsonDocument.Parse(json).RootElement);
    }

    public static void CustomObjectLifecycle(EditorWorkspace workspace)
    {
        Exec(workspace, "cmd-add-1", """
          "action": "objectDefinitionAdd",
          "definition": {
            "id": "Enemy_Slime",
            "name": "Slime",
            "color": "#45CC77",
            "layer": 2,
            "placement": 0,
            "width": 1,
            "height": 1,
            "minimumWidth": 1,
            "minimumHeight": 1,
            "resizable": false,
            "rotatable": false,
            "flippable": true,
            "minimumNodes": 0,
            "maximumNodes": 0,
            "properties": [
              { "key": "hp", "label": "HP", "kind": 1, "defaultValue": "30", "required": true, "min": 1, "max": 999, "choices": [] },
              { "key": "patrolTarget", "label": "Patrol Target", "kind": 7, "defaultValue": "", "required": false, "min": -1e308, "max": 1e308, "choices": [] },
              { "key": "spawnOffset", "label": "Offset", "kind": 8, "defaultValue": "0,0", "required": false, "min": -1e308, "max": 1e308, "choices": [] }
            ]
          }
        """);
        if (!workspace.Catalog.Objects.TryGetValue("Enemy_Slime", out var created))
            throw new Exception("Custom object definition should be registered in catalog.");
        if (created.fields.Count != 3 || created.fields[1].kind != MapFieldKind.EntityRef || created.fields[2].kind != MapFieldKind.Point)
            throw new Exception("Custom fields including EntityRef and Point must persist.");

        Exec(workspace, "cmd-upd-2", """
          "action": "objectDefinitionUpdate",
          "id": "Enemy_Slime",
          "definition": {
            "id": "Enemy_Slime",
            "name": "Green Slime",
            "color": "#22AA55",
            "layer": 2,
            "placement": 0,
            "width": 2,
            "height": 1,
            "minimumWidth": 1,
            "minimumHeight": 1,
            "resizable": true,
            "rotatable": false,
            "flippable": true,
            "minimumNodes": 0,
            "maximumNodes": 0,
            "properties": [
              { "key": "hp", "label": "HP", "kind": 1, "defaultValue": "50", "required": true, "min": 1, "max": 999, "choices": [] }
            ]
          }
        """);
        if (workspace.Catalog.Objects["Enemy_Slime"].displayName != "Green Slime")
            throw new Exception("Updated object display name should persist.");

        // Consecutive same-length catalog mutation (color hex swap) must force refresh without leaving stale fingerprint
        Exec(workspace, "cmd-upd-3", """
          "action": "objectDefinitionUpdate",
          "id": "Enemy_Slime",
          "definition": {
            "id": "Enemy_Slime",
            "name": "Green Slime",
            "color": "#33BB66",
            "layer": 2,
            "placement": 0,
            "width": 2,
            "height": 1,
            "minimumWidth": 1,
            "minimumHeight": 1,
            "resizable": true,
            "rotatable": false,
            "flippable": true,
            "minimumNodes": 0,
            "maximumNodes": 0,
            "properties": [
              { "key": "hp", "label": "HP", "kind": 1, "defaultValue": "50", "required": true, "min": 1, "max": 999, "choices": [] }
            ]
          }
        """);

        // Malformed sprite path traversal must be rejected before publishing to disk
        bool threwBadSprite = false;
        try
        {
            Exec(workspace, "cmd-bad-sprite", """
              "action": "objectDefinitionAdd",
              "definition": {
                "id": "Bad_Sprite",
                "name": "Bad Sprite",
                "color": "#AA3333",
                "layer": 2,
                "placement": 0,
                "width": 1,
                "height": 1,
                "minimumWidth": 1,
                "minimumHeight": 1,
                "resizable": false,
                "rotatable": false,
                "flippable": false,
                "minimumNodes": 0,
                "maximumNodes": 0,
                "sprite": { "asset": "Textures/../secret.png", "x": 0, "y": 0, "width": 16, "height": 16 },
                "properties": []
              }
            """);
        }
        catch (ArgumentException) { threwBadSprite = true; }
        if (!threwBadSprite) throw new Exception("Malformed object sprite path must be rejected before disk write.");

        // Built-in definitions cannot be deleted
        bool threwBuiltIn = false;
        try { Exec(workspace, "cmd-del-builtin", "\"action\":\"objectDefinitionDelete\",\"id\":\"Portal\""); }
        catch (ArgumentException) { threwBuiltIn = true; }
        if (!threwBuiltIn) throw new Exception("Built-in object definition deletion must be rejected.");

        // Placed custom instances must block deletion until removed
        var firstRoom = workspace.Session.Document.rooms[0];
        firstRoom.objects.Add(new MapObject
        {
            id = "placed-slime-1",
            definition = "Enemy_Slime",
            layer = MapLayer.Entities,
            x = 1,
            y = 1,
            width = 2,
            height = 1,
            properties = [new MapProperty { key = "hp", value = "50" }]
        });
        bool threwPlaced = false;
        try { Exec(workspace, "cmd-del-placed", "\"action\":\"objectDefinitionDelete\",\"id\":\"Enemy_Slime\""); }
        catch (ArgumentException) { threwPlaced = true; }
        if (!threwPlaced) throw new Exception("Deleting an object definition with placed instances must be rejected.");
        firstRoom.objects.RemoveAll(o => o.id == "placed-slime-1");

        // Delete unused custom definition
        Exec(workspace, "cmd-del-custom", "\"action\":\"objectDefinitionDelete\",\"id\":\"Enemy_Slime\"");
        if (workspace.Catalog.Objects.ContainsKey("Enemy_Slime"))
            throw new Exception("Deleted custom object definition should be removed.");
    }

    public static void WeightedVariantsAndAutoRules(EditorWorkspace workspace)
    {
        string paletteId = workspace.Catalog.AddPalette("Mossy Stone", "#4C8A62");
        JsonElement currentMaterial = workspace.Catalog.Material(paletteId);
        string sourceAsset = currentMaterial.GetProperty("editorTileset").GetProperty("source").GetString()!;
        // Upload two separate external PNG sources for a weighted variant and an auto-rule decoration
        string samplePngB64 = Convert.ToBase64String(File.ReadAllBytes(workspace.Files.Asset(sourceAsset)));
        var uploads = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["upload:variant-extra"] = samplePngB64,
            ["upload:deco-extra"] = samplePngB64
        };
        var settings = new PaletteTileset(
            "four",
            sourceAsset,
            [
                new TilesetSlot(0, 0, sourceAsset),
                new TilesetSlot(16, 0, sourceAsset),
                new TilesetSlot(32, 0, sourceAsset),
                new TilesetSlot(48, 0, sourceAsset),
                new TilesetSlot(0, 16, sourceAsset),
                new TilesetSlot(16, 16, sourceAsset),
                new TilesetSlot(32, 16, sourceAsset),
                new TilesetSlot(48, 16, sourceAsset)
            ],
            "",
            [new TilesetVariant(3, 48, 0, 5, "upload:variant-extra"), new TilesetVariant(0, 0, 0, 3, sourceAsset)],
            [new TilesetAutoRule("grass-top", "Grass Tuft", "?0??1????", 0.5f, 0, 1, 1f, true, 0, 0, "upload:deco-extra")]
        );
        workspace.Catalog.ConfigurePalette(paletteId, "Mossy Stone", "#4C8A62", settings, null, currentMaterial, uploads);
        JsonElement updated = workspace.Catalog.Material(paletteId);
        int spriteCount = updated.GetProperty("sprites").GetArrayLength();
        if (spriteCount != 53)
            throw new Exception($"Expected 51 base sprites + 2 weighted variants = 53, got {spriteCount}.");
        int ruleCount = updated.GetProperty("autoRules").GetArrayLength();
        if (ruleCount != 1)
            throw new Exception($"Expected 1 auto-layer rule, got {ruleCount}.");
        if (updated.GetProperty("autoRules")[0].GetProperty("offsetY").GetInt32() != 1)
            throw new Exception("Auto-layer rule offsetY should persist.");
        string variantAsset = updated.GetProperty("editorTileset").GetProperty("variants")[0].GetProperty("asset").GetString()!;
        string decoAsset = updated.GetProperty("editorTileset").GetProperty("autoRules")[0].GetProperty("asset").GetString()!;
        // Project bundle export must retain separate variant and auto-rule source PNGs
        var snapshot = workspace.CaptureProjectBundle(workspace.InstanceId, workspace.DocumentRevision, workspace.CatalogRevision);
        using var zipStream = new MemoryStream();
        ProjectBundleExporter.Write(snapshot, workspace.Files, zipStream);
        zipStream.Position = 0;
        using var archive = new System.IO.Compression.ZipArchive(zipStream, System.IO.Compression.ZipArchiveMode.Read);
        if (archive.GetEntry(variantAsset) == null)
            throw new Exception("Project bundle must include separate weighted variant source PNG: " + variantAsset);
        if (archive.GetEntry(decoAsset) == null)
            throw new Exception("Project bundle must include separate auto-rule decoration source PNG: " + decoAsset);
    }

    public static void SampleBackdropsRegistered(EditorWorkspace workspace)
    {
        string[] assets = workspace.Files.ListBackdropAssets();
        if (assets.Length < 19)
            throw new Exception($"Expected at least 19 sample backdrop PNGs, found {assets.Length}.");
        foreach (string required in new[]
        {
            "Textures/bg/grassland/01-sky.png",
            "Textures/bg/ancient-ruins/02-citadel.png",
            "Textures/bg/ice-cavern/03-crystals.png",
            "Textures/bg/volcanic/04-embers-fg.png",
            "Textures/bg/rock/01-cavern.png"
        })
        {
            if (!assets.Contains(required))
                throw new Exception("Missing registered sample backdrop: " + required);
            string resolved = workspace.Files.Asset(required);
            if (!File.Exists(resolved))
                throw new Exception("Sample backdrop file not found on disk: " + resolved);
        }
    }

    public static void ProceduralAndRoomBackgroundWorkflow(EditorWorkspace workspace)
    {
        void Send(string action, object? values = null)
        {
            var payload = new Dictionary<string, object?>
            {
                ["action"] = action,
                ["clientId"] = "test-client",
                ["commandId"] = Guid.NewGuid().ToString("N"),
                ["expectedInstanceId"] = workspace.InstanceId,
                ["expectedRevision"] = workspace.Revision
            };
            if (values != null)
            {
                using var doc = JsonDocument.Parse(JsonSerializer.Serialize(values));
                foreach (var prop in doc.RootElement.EnumerateObject())
                    payload[prop.Name] = prop.Value.Clone();
            }
            using var cmd = JsonDocument.Parse(JsonSerializer.Serialize(payload));
            workspace.Command(cmd.RootElement);
        }

        Send("generateMinimap", new
        {
            roomCount = 6,
            seed = 42,
            chipIds = new[] { "16x8", "24x16" },
            colors = new[] { "#638851", "#B9643E" },
            automaticThemes = false,
            generateTiles = true,
            tileTheme = "auto",
            tileDifficulty = "normal",
            tileSlopes = true,
            generateBackgrounds = true,
            discard = true
        });
        if (workspace.Session.Document.stylegrounds.Count == 0)
            throw new Exception("Expected procedural generation with generateBackgrounds=true to populate stylegrounds.");
        foreach (var room in workspace.Session.Document.rooms)
        {
            bool matched = workspace.Session.Document.stylegrounds.Any(s =>
                MapStylegroundEditing.MatchesRoom(workspace.Session.Document, s.id, room.name));
            if (!matched)
                throw new Exception($"Generated room '{room.name}' did not match any generated styleground.");
        }

        Send("generateMinimap", new
        {
            roomCount = 4,
            seed = 77,
            chipIds = new[] { "16x8" },
            colors = new[] { "#749DA4" },
            automaticThemes = false,
            generateTiles = true,
            tileTheme = "biome-ice-cavern",
            tileDifficulty = "easy",
            tileSlopes = true,
            generateBackgrounds = false,
            discard = true
        });
        if (workspace.Session.Document.stylegrounds.Count != 0)
            throw new Exception("Expected generateBackgrounds=false to leave stylegrounds empty.");

        Send("roomRandomizeTiles", new { seed = 101, tileSlopes = true, generateBackgrounds = false });
        if (workspace.Session.Document.stylegrounds.Count != 0)
            throw new Exception("Expected roomRandomizeTiles with generateBackgrounds=false to leave stylegrounds empty.");

        Send("roomRandomizeTiles", new { seed = 102, tileSlopes = true, generateBackgrounds = true });
        var firstRoom = workspace.Session.Document.rooms[0];
        if (!workspace.Session.Document.stylegrounds.Any(s =>
                s.texture.Contains("ice-cavern", StringComparison.Ordinal) &&
                MapStylegroundEditing.MatchesRoom(workspace.Session.Document, s.id, firstRoom.name)))
            throw new Exception("Expected roomRandomizeTiles with generateBackgrounds=true to attach ice-cavern backdrop.");

        Send("roomSetBackground", new { preset = "volcanic" });
        if (workspace.Session.Document.stylegrounds.Any(s =>
                s.texture.Contains("ice-cavern", StringComparison.Ordinal) &&
                MapStylegroundEditing.MatchesRoom(workspace.Session.Document, s.id, firstRoom.name)))
            throw new Exception("Switching room background preset should detach previous biome layers.");
        if (!workspace.Session.Document.stylegrounds.Any(s =>
                s.texture == "Textures/bg/volcanic/01-sky.png" &&
                MapStylegroundEditing.MatchesRoom(workspace.Session.Document, s.id, firstRoom.name)))
            throw new Exception("Expected roomSetBackground('volcanic') to attach volcanic backdrop.");

        Send("roomSetBackground", new { preset = "" });
        if (workspace.Session.Document.stylegrounds.Any(s =>
                MapStylegroundEditing.MatchesRoom(workspace.Session.Document, s.id, firstRoom.name)))
            throw new Exception("Expected roomSetBackground('') to clear matching backdrops for selected room.");

        Send("undo");
        if (!workspace.Session.Document.stylegrounds.Any(s =>
                s.texture == "Textures/bg/volcanic/01-sky.png" &&
                MapStylegroundEditing.MatchesRoom(workspace.Session.Document, s.id, firstRoom.name)))
            throw new Exception("Undo should restore volcanic room background in one step.");

        // Renaming a room must update styleground roomFilter tokens atomically
        Send("roomProperties", new
        {
            id = firstRoom.id,
            x = firstRoom.x,
            y = firstRoom.y,
            width = firstRoom.width,
            height = firstRoom.height,
            crop = false,
            name = "VolcanoEntry",
            visible = firstRoom.visible,
            locked = firstRoom.locked
        });
        if (!workspace.Session.Document.stylegrounds.Any(s =>
                s.texture == "Textures/bg/volcanic/01-sky.png" &&
                MapStylegroundEditing.MatchesRoom(workspace.Session.Document, s.id, "VolcanoEntry")))
            throw new Exception("Renaming a room should keep its assigned backdrop matching the new room name.");
    }
}
