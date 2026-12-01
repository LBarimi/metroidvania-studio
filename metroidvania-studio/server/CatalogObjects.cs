using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using MetroidvaniaStudio;
using MetroidvaniaStudio.Primitives;

namespace MetroidvaniaStudio.Server;

public sealed partial class Catalog
{
    private static readonly HashSet<string> BuiltInObjectIds = new(StringComparer.OrdinalIgnoreCase)
    {
        "Spawn", "Portal", "InvisibleWall", "Path", "Respawn", "Area", "Marker", "Object"
    };

    public static bool IsBuiltInObjectId(string id) => BuiltInObjectIds.Contains(id);

    public string AddObjectDefinition(ObjectData input)
    {
        (ObjectData normalized, _) = NormalizeObjectData(input, requireUniqueId: true, existingId: null);
        return SaveObjectMutation(objects =>
        {
            objects.Add(SerializeObjectData(normalized));
            return normalized.id;
        }, normalized.id);
    }

    public void UpdateObjectDefinition(string id, ObjectData input, IReadOnlyList<MapRoom>? activeRooms = null, JsonElement? expectedObject = null)
    {
        id = (id ?? "").Trim();
        if (id.Length == 0) throw new ArgumentException("Object definition ID is required.");
        if (input == null) throw new ArgumentException("Object definition data is required.");
        if (!Objects.TryGetValue(id, out MapObjectDefinition? existing))
            throw new ArgumentException("Object definition not found.");
        if (expectedObject is { ValueKind: JsonValueKind.Object } expected)
        {
            JsonElement current = Data.GetProperty("objects").EnumerateArray()
                .FirstOrDefault(o => string.Equals(o.GetProperty("id").GetString(), existing.id, StringComparison.OrdinalIgnoreCase));
            if (current.ValueKind != JsonValueKind.Object
                || !JsonNode.DeepEquals(JsonNode.Parse(current.GetRawText()), JsonNode.Parse(expected.GetRawText())))
                throw new WorkspaceConflict("The object definition changed. Reopen its settings.");
        }
        input.id = existing.id;
        if (IsBuiltInObjectId(existing.id) && input.layer != (int)existing.layer)
            throw new ArgumentException("Built-in object definitions cannot change their layer.");
        (ObjectData normalized, MapObjectDefinition validated) = NormalizeObjectData(input, requireUniqueId: false, existingId: existing.id);
        if (activeRooms != null)
        {
            foreach (MapRoom room in activeRooms)
            {
                foreach (MapObject placed in room.objects)
                {
                    if (!string.Equals(placed.definition, existing.id, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!validated.SupportsLayer(placed.layer))
                        throw new ArgumentException("Placed instances use a different layer than the updated object definition.");
                    validated.ValidateObject(placed);
                }
            }
        }
        SaveObjectMutation(objects =>
        {
            for (int i = 0; i < objects.Count; i++)
            {
                if (string.Equals(objects[i]?["id"]?.GetValue<string>(), existing.id, StringComparison.OrdinalIgnoreCase))
                {
                    objects[i] = SerializeObjectData(normalized);
                    return existing.id;
                }
            }
            throw new ArgumentException("Object definition not found.");
        }, existing.id);
    }

    public string DeleteObjectDefinition(string id, IReadOnlyList<MapRoom> activeRooms)
    {
        id = (id ?? "").Trim();
        if (id.Length == 0) throw new ArgumentException("Object definition ID is required.");
        if (IsBuiltInObjectId(id))
            throw new ArgumentException("Built-in object definitions cannot be deleted.");
        if (!Objects.TryGetValue(id, out MapObjectDefinition? existing))
            throw new ArgumentException("Object definition not found.");
        foreach (MapRoom room in activeRooms)
        {
            if (room.objects.Any(item => string.Equals(item.definition, existing.id, StringComparison.OrdinalIgnoreCase)))
                throw new ArgumentException("Remove placed instances of this object definition before deleting it.");
        }
        return SaveObjectMutation(objects =>
        {
            for (int i = 0; i < objects.Count; i++)
            {
                if (string.Equals(objects[i]?["id"]?.GetValue<string>(), existing.id, StringComparison.OrdinalIgnoreCase))
                {
                    objects.RemoveAt(i);
                    return existing.id;
                }
            }
            throw new ArgumentException("Object definition not found.");
        }, existing.id);
    }

    private (ObjectData Data, MapObjectDefinition Definition) NormalizeObjectData(ObjectData input, bool requireUniqueId, string? existingId)
    {
        if (input == null) throw new ArgumentException("Object definition data is required.");
        string id = (input.id ?? "").Trim();
        string name = (input.name ?? "").Trim();
        string color = (input.color ?? "").Trim().ToUpperInvariant();
        if (id.Length is 0 or > 64 || !id.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-'))
            throw new ArgumentException("Object ID must use 1 to 64 ASCII letters, digits, hyphens, or underscores.");
        if (name.Length is 0 or > 80 || name.Any(char.IsControl))
            throw new ArgumentException("Object name must contain 1 to 80 characters without line breaks.");
        if (!IsPortableHexColor(color) || !ColorText.TryParseHtmlString(color, out _))
            throw new ArgumentException("Choose a valid HEX color such as #5CA8FF.");
        if (requireUniqueId && Objects.ContainsKey(id))
            throw new ArgumentException("An object definition with that ID already exists.");
        if (Objects.Values.Any(existing => !string.Equals(existing.id, existingId, StringComparison.OrdinalIgnoreCase)
            && string.Equals(existing.displayName, name, StringComparison.OrdinalIgnoreCase)))
            throw new ArgumentException("An object definition with that name already exists.");
        if (input.layer < (int)MapLayer.Entities || input.layer > (int)MapLayer.BackgroundDecals)
            throw new ArgumentException("Object definitions must use an entity, trigger, or decal layer.");
        if (!Enum.IsDefined(typeof(MapPlacementKind), input.placement))
            throw new ArgumentException("Unknown object placement kind.");
        float minW = input.minimumWidth > 0 ? input.minimumWidth : 1f;
        float minH = input.minimumHeight > 0 ? input.minimumHeight : 1f;
        float width = input.width >= minW ? input.width : minW;
        float height = input.height >= minH ? input.height : minH;
        int minNodes = input.placement == (int)MapPlacementKind.Nodes ? Math.Max(0, input.minimumNodes) : 0;
        int maxNodes = input.placement == (int)MapPlacementKind.Nodes ? (input.maximumNodes == 0 ? -1 : input.maximumNodes) : 0;

        var fields = new List<MapFieldDefinition>();
        if (input.properties != null)
        {
            if (input.properties.Count > MaximumFieldsPerObjectDefinition)
                throw new ArgumentException($"An object definition can have at most {MaximumFieldsPerObjectDefinition} fields.");
            foreach (MapFieldDefinition raw in input.properties)
            {
                if (raw == null) throw new ArgumentException("Object fields cannot be null.");
                string key = (raw.key ?? "").Trim();
                string label = string.IsNullOrWhiteSpace(raw.label) ? key : raw.label.Trim();
                if (key.Length is 0 or > 64 || key.Any(char.IsControl))
                    throw new ArgumentException("Field keys must contain 1 to 64 characters without line breaks.");
                string[] choices = raw.kind == MapFieldKind.Choice
                    ? (raw.choices ?? []).Select(c => (c ?? "").Trim()).Where(c => c.Length > 0).Distinct(StringComparer.Ordinal).ToArray()
                    : [];
                var field = new MapFieldDefinition
                {
                    key = key,
                    label = label,
                    kind = raw.kind,
                    defaultValue = raw.defaultValue ?? "",
                    required = raw.required,
                    min = double.IsNaN(raw.min) || double.IsInfinity(raw.min) ? double.MinValue : raw.min,
                    max = double.IsNaN(raw.max) || double.IsInfinity(raw.max) ? double.MaxValue : raw.max,
                    choices = choices
                };
                fields.Add(field);
            }
        }

        var validated = new MapObjectDefinition
        {
            id = id,
            displayName = name,
            layer = (MapLayer)input.layer,
            placement = (MapPlacementKind)input.placement,
            defaultSize = new Vector2(width, height),
            minimumSize = new Vector2(minW, minH),
            resizable = input.resizable,
            rotatable = input.rotatable,
            flippable = input.flippable,
            minimumNodes = minNodes,
            maximumNodes = maxNodes,
            fields = fields
        };
        validated.ValidateDefinition();
        SpriteData? sprite = NormalizeSprite(input.sprite);

        return (new ObjectData
        {
            id = id,
            name = name,
            color = color,
            layer = input.layer,
            placement = input.placement,
            width = width,
            height = height,
            minimumWidth = minW,
            minimumHeight = minH,
            resizable = input.resizable,
            rotatable = input.rotatable,
            flippable = input.flippable,
            minimumNodes = minNodes,
            maximumNodes = maxNodes,
            sprite = sprite,
            properties = fields
        }, validated);
    }

    private static SpriteData? NormalizeSprite(SpriteData? sprite)
    {
        if (sprite == null) return null;
        string asset = (sprite.asset ?? "").Trim();
        bool placeholder = asset.Length == 0 && sprite.x == 0 && sprite.y == 0 && sprite.width == 0 && sprite.height == 0;
        if (!placeholder)
        {
            if (!asset.StartsWith("Textures/", StringComparison.Ordinal) || asset.Contains('\\')
                || asset.Any(char.IsControl) || asset.Split('/').Any(seg => seg is "" or "." or ".."))
                throw new ArgumentException("Object sprite assets must use a valid Textures/ resource path.");
            if (sprite.x < 0 || sprite.y < 0 || sprite.width <= 0 || sprite.height <= 0
                || sprite.x > 1000000 || sprite.y > 1000000 || sprite.width > 1000000 || sprite.height > 1000000)
                throw new ArgumentException("Object sprite rectangles must be positive and bounded.");
        }
        if (sprite.mask < 0 || sprite.mask > 255)
            throw new ArgumentException("Object sprite mask must be between 0 and 255.");
        if (sprite.shape < 0 || sprite.shape > 4)
            throw new ArgumentException("Object sprite shape must be between 0 and 4.");
        int weight = sprite.weight == 0 ? 1 : sprite.weight;
        if (weight < 1 || weight > 10000)
            throw new ArgumentException("Object sprite weight must be between 1 and 10000.");
        return new SpriteData
        {
            asset = asset,
            x = sprite.x,
            y = sprite.y,
            width = sprite.width,
            height = sprite.height,
            mask = sprite.mask,
            shape = sprite.shape,
            weight = weight
        };
    }

    private static JsonNode SerializeObjectData(ObjectData data)
    {
        var fields = new JsonArray();
        foreach (MapFieldDefinition field in data.properties)
        {
            var entry = new JsonObject
            {
                ["key"] = field.key,
                ["label"] = field.label,
                ["kind"] = (int)field.kind,
                ["defaultValue"] = field.defaultValue ?? "",
                ["required"] = field.required,
                ["min"] = field.min,
                ["max"] = field.max,
                ["choices"] = new JsonArray((field.choices ?? []).Select(c => JsonValue.Create(c)).ToArray())
            };
            fields.Add(entry);
        }
        var node = new JsonObject
        {
            ["id"] = data.id,
            ["name"] = data.name,
            ["color"] = data.color,
            ["layer"] = data.layer,
            ["placement"] = data.placement,
            ["width"] = data.width,
            ["height"] = data.height,
            ["minimumWidth"] = data.minimumWidth,
            ["minimumHeight"] = data.minimumHeight,
            ["resizable"] = data.resizable,
            ["rotatable"] = data.rotatable,
            ["flippable"] = data.flippable,
            ["minimumNodes"] = data.minimumNodes,
            ["maximumNodes"] = data.maximumNodes,
            ["properties"] = fields
        };
        if (data.sprite != null) node["sprite"] = JsonSerializer.SerializeToNode(data.sprite, Json);
        return node;
    }

    private string SaveObjectMutation(Func<JsonArray, string> mutate, string resultId)
    {
        string source = files.CatalogPath, destination = files.CatalogWritePath;
        ProjectFiles.DiskFingerprint? expected = null;
        if (File.Exists(source))
        {
            var info = new FileInfo(source);
            StableContent current = ReadBounded(source, info.LastWriteTimeUtc, info.Length);
            if (!loadedFromFile || current.Fingerprint != modifiedFingerprint)
                throw new WorkspaceConflict("The resource catalog changed. Wait for it to reload before editing object definitions.");
            if (string.Equals(source, destination, ProjectFiles.PathComparison))
                expected = new ProjectFiles.DiskFingerprint(info.Length, info.LastWriteTimeUtc.Ticks, current.Fingerprint);
        }
        else if (loadedFromFile)
            throw new WorkspaceConflict("The resource catalog was removed. Wait for it to reload before editing object definitions.");

        var nextNode = JsonNode.Parse(Data.GetRawText())!;
        var objectsArray = nextNode["objects"]!.AsArray();
        string returned = mutate(objectsArray);
        string serialized = nextNode.ToJsonString();
        byte[] bytes = Utf8.GetBytes(serialized);
        if (bytes.LongLength > MaximumCatalogBytes) throw new InvalidDataException("The resource catalog is full.");
        JsonElement next = ParseClone(serialized);
        ValidateComplexity(next);
        files.PublishTextureCatalog(serialized, expected);
        Refresh(force: true);
        return returned;
    }
}
