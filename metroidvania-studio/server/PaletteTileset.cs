using MetroidvaniaStudio;

namespace MetroidvaniaStudio.Server;

public sealed record TilesetSlot(int x, int y, string? asset = null);
public sealed record TilesetVariant(int slot, int x, int y, int weight = 1, string? asset = null);
public sealed record TilesetAutoRule(string id, string name, string pattern, float chance = 1f, int offsetX = 0, int offsetY = 0, float alpha = 1f, bool enabled = true, int x = 0, int y = 0, string? asset = null);
public sealed record PaletteTileset(string mode, string source, TilesetSlot?[] slots, string atlasHash = "", TilesetVariant[]? variants = null, TilesetAutoRule[]? autoRules = null);

internal static class TilesetComposer
{
    public sealed record ComposedResult(byte[] Png, List<SpriteData> Sprites, List<AutoLayerRuleData> AutoRules);
    internal static readonly int[] Masks = TileMask.GetValidMasks();
    private static readonly int[] CanonicalMasks = [124, 112, 127];
    public static ComposedResult Compose(string asset, string color, PaletteTileset settings, PngRaster? source, IReadOnlyDictionary<string, PngRaster>? sources = null)
    {
        var template = PaletteAtlas.Create(asset, color);
        if (settings.mode == "template") return new ComposedResult(template.Png, template.Sprites, []);
        if (settings.mode is not ("four" or "blob47") || source == null) throw new ArgumentException("@tilesetInvalidSettings");
        int count = settings.mode == "four" ? 8 : 51;
        if (settings.slots.Length != count) throw new ArgumentException("@tilesetInvalidSettings");
        foreach (var slot in settings.slots)
            if (slot != null)
            {
                var pixels = Source(slot.asset);
                if (slot.x < 0 || slot.y < 0 || slot.x > pixels.Width - 16 || slot.y > pixels.Height - 16) throw new ArgumentException("@tilesetSlotOutside");
            }
        if (settings.mode == "four" && settings.slots.Take(4).Any(slot => slot == null)) throw new ArgumentException("@tilesetFourRequired");

        var variants = settings.variants ?? [];
        var rules = settings.autoRules ?? [];
        int extraCount = variants.Length + rules.Length;
        int totalTiles = 51 + extraCount;
        int columns = 8, rows = Math.Max(7, (totalTiles + columns - 1) / columns);
        int width = columns * 16, height = rows * 16;

        var basePixels = PngRaster.Decode(template.Png);
        var target = extraCount == 0 ? basePixels : new PngRaster(width, height, new byte[width * height * 4]);
        var sprites = new List<SpriteData>(51 + variants.Length);
        for (int index = 0; index < 51; index++)
        {
            var baseSprite = template.Sprites[index];
            sprites.Add(new SpriteData { asset = asset, x = baseSprite.x, y = baseSprite.y, width = 16, height = 16, mask = baseSprite.mask, shape = baseSprite.shape, weight = 1 });
            int left = baseSprite.x, top = target.Height - baseSprite.y - 16;
            if (extraCount > 0)
            {
                int srcTop = basePixels.Height - baseSprite.y - 16;
                for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++)
                    target.CopyPixel(basePixels, baseSprite.x + x, srcTop + y, left + x, top + y);
            }
            for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++)
            {
                var part = settings.mode == "four" && index < 47 ? FourPart(Masks[index], x, y) : (slot: settings.mode == "four" ? index - 43 : index, rotation: 0);
                int slotIndex = part.slot;
                var slot = settings.slots[slotIndex]; if (slot == null) continue;
                int sx = x, sy = y;
                (sx, sy) = part.rotation switch { 1 => (y, 15 - x), 2 => (15 - x, 15 - y), 3 => (15 - y, x), _ => (x, y) };
                target.CopyPixel(Source(slot.asset), slot.x + sx, slot.y + sy, left + x, top + y);
            }
        }

        int cursor = 51;
        foreach (var variant in variants)
        {
            if (variant == null) throw new ArgumentException("@tilesetInvalidSettings");
            var pixels = Source(variant.asset);
            if (variant.x < 0 || variant.y < 0 || variant.x > pixels.Width - 16 || variant.y > pixels.Height - 16)
                throw new ArgumentException("@tilesetSlotOutside");
            int shape = 0, mask = 255;
            if (settings.mode == "four")
            {
                if (variant.slot < 0 || variant.slot >= 8) throw new ArgumentException("@tilesetInvalidSettings");
                if (variant.slot < 4) mask = new[] { 124, 112, 127, 255 }[variant.slot];
                else { shape = variant.slot - 3; mask = 0; }
            }
            else
            {
                if (variant.slot < 0 || variant.slot >= 51) throw new ArgumentException("@tilesetInvalidSettings");
                if (variant.slot < 47) mask = Masks[variant.slot];
                else { shape = variant.slot - 46; mask = 0; }
            }
            int left = cursor % columns * 16, bottom = cursor / columns * 16, top = target.Height - bottom - 16;
            for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++)
                target.CopyPixel(pixels, variant.x + x, variant.y + y, left + x, top + y);
            sprites.Add(new SpriteData { asset = asset, x = left, y = bottom, width = 16, height = 16, mask = mask, shape = shape, weight = Math.Clamp(variant.weight, 1, 10000) });
            cursor++;
        }

        var composedRules = new List<AutoLayerRuleData>(rules.Length);
        foreach (var rule in rules)
        {
            if (rule == null || string.IsNullOrEmpty(rule.pattern) || rule.pattern.Length != 9
                || rule.pattern.Any(c => c is not ('0' or '1' or '?' or '.'))
                || !float.IsFinite(rule.chance) || !float.IsFinite(rule.alpha))
                throw new ArgumentException("@tilesetInvalidSettings");
            var pixels = Source(rule.asset);
            if (rule.x < 0 || rule.y < 0 || rule.x > pixels.Width - 16 || rule.y > pixels.Height - 16)
                throw new ArgumentException("@tilesetSlotOutside");
            int left = cursor % columns * 16, bottom = cursor / columns * 16, top = target.Height - bottom - 16;
            for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++)
                target.CopyPixel(pixels, rule.x + x, rule.y + y, left + x, top + y);
            composedRules.Add(new AutoLayerRuleData
            {
                id = string.IsNullOrWhiteSpace(rule.id) ? Guid.NewGuid().ToString("N") : rule.id.Trim(),
                name = string.IsNullOrWhiteSpace(rule.name) ? "Rule" : rule.name.Trim(),
                pattern = rule.pattern,
                chance = Math.Clamp(rule.chance, 0f, 1f),
                offsetX = Math.Clamp(rule.offsetX, -2, 2),
                offsetY = Math.Clamp(rule.offsetY, -2, 2),
                alpha = Math.Clamp(rule.alpha, 0f, 1f),
                enabled = rule.enabled,
                sprite = new SpriteData { asset = asset, x = left, y = bottom, width = 16, height = 16, mask = 0, shape = 0, weight = 1 }
            });
            cursor++;
        }

        return new ComposedResult(target.Encode(), sprites, composedRules);
        PngRaster Source(string? assetName) => string.IsNullOrEmpty(assetName) ? source! : sources != null && sources.TryGetValue(assetName, out var value)
            ? value : throw new ArgumentException("@tilesetChooseImage");
    }
    internal static (int slot, int rotation) FourPart(int mask, int x, int y)
    {
        // Preserve entire source sprites for the ordinary edge, convex corner and concave corner.
        for (int slot = 0; slot < CanonicalMasks.Length; slot++) for (int turn = 0; turn < 4; turn++)
        {
            int shift = turn * 2, rotated = (CanonicalMasks[slot] << shift | CanonicalMasks[slot] >> (8 - shift)) & 255;
            if (mask == rotated) return (slot, turn);
        }
        bool horizontal = (mask & (x < 8 ? TileMask.W : TileMask.E)) != 0, vertical = (mask & (y < 8 ? TileMask.N : TileMask.S)) != 0;
        int diagonal = y < 8 ? x < 8 ? TileMask.NW : TileMask.NE : x < 8 ? TileMask.SW : TileMask.SE;
        if (!horizontal && !vertical) return (1, y < 8 ? x < 8 ? 3 : 0 : x < 8 ? 2 : 1);
        if (horizontal && vertical) return (mask & diagonal) != 0 ? (3, 0) : (2, y < 8 ? x < 8 ? 0 : 1 : x < 8 ? 3 : 2);
        return (0, !vertical ? y < 8 ? 0 : 2 : x < 8 ? 3 : 1);
    }
    public static byte[] Template(string mode, string color)
    {
        var result = PaletteAtlas.Create("", color);
        if (mode == "blob47")
        {
            var pixels = PngRaster.Decode(result.Png); var ordered = new PngRaster(128, 112, new byte[128 * 112 * 4]);
            for (int i = 0; i < 51; i++) for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++)
                ordered.CopyPixel(pixels, result.Sprites[i].x + x, pixels.Height - result.Sprites[i].y - 16 + y, i % 8 * 16 + x, i / 8 * 16 + y);
            return ordered.Encode();
        }
        if (mode != "four") throw new ArgumentException("@tilesetInvalidSettings");
        var source = PngRaster.Decode(result.Png); var target = new PngRaster(64, 32, new byte[64 * 32 * 4]);
        int[] indices = [Array.IndexOf(Masks, 124), Array.IndexOf(Masks, 112), Array.IndexOf(Masks, 127), Array.IndexOf(Masks, 255), 47, 48, 49, 50];
        for (int i = 0; i < 8; i++)
        {
            var sprite = result.Sprites[indices[i]];
            for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++)
                target.CopyPixel(source, sprite.x + x, source.Height - sprite.y - 16 + y, i % 4 * 16 + x, i / 4 * 16 + y);
        }
        return target.Encode();
    }
}
