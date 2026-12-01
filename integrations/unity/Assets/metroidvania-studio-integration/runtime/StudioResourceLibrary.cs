using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Tilemaps;

namespace MetroidvaniaStudio.Integration
{
    public sealed class StudioResourceLibrary : ScriptableObject
    {
        [Serializable] public sealed class TileEntry { public string material; public int mask; public TileShape shape; public int weight = 1; public Tile tile; }
        [Serializable] public sealed class AutoRuleEntry { public string material; public int ruleIndex; public string id; public string name; public string pattern; public float chance = 1f; public int offsetX; public int offsetY; public float alpha = 1f; public bool enabled = true; public Sprite sprite; }
        [Serializable] public sealed class ObjectEntry { public string definition; public Sprite sprite; }
        public int ppu = 16;
        public List<TileEntry> tiles = new List<TileEntry>();
        public List<AutoRuleEntry> autoRules = new List<AutoRuleEntry>();
        public List<ObjectEntry> objects = new List<ObjectEntry>();
        private Dictionary<string, List<TileEntry>> tileIndex;
        private Dictionary<string, List<AutoRuleEntry>> autoRuleIndex;
        private Dictionary<string, Sprite> objectIndex;
        private static string Key(string material, int mask, TileShape shape) => material + ":" + mask + ":" + (int)shape;
        private void OnEnable() { tileIndex = null; autoRuleIndex = null; objectIndex = null; }
        public Tile ResolveTile(string material, int mask, TileShape shape, string roomId = "", int x = 0, int y = 0)
        {
            if (tileIndex == null)
            {
                tileIndex = new Dictionary<string, List<TileEntry>>(StringComparer.Ordinal);
                foreach (var entry in tiles)
                {
                    string key = Key(entry.material, entry.mask, entry.shape);
                    if (!tileIndex.TryGetValue(key, out var list)) { list = new List<TileEntry>(); tileIndex[key] = list; }
                    list.Add(entry);
                }
            }
            if (!tileIndex.TryGetValue(Key(material, shape == TileShape.Solid ? mask : 0, shape), out var candidates))
                tileIndex.TryGetValue(Key(material, 0, shape), out candidates);
            if (candidates == null || candidates.Count == 0)
                throw new InvalidOperationException("Missing tile resource: " + material);
            if (candidates.Count == 1) return candidates[0].tile;
            var weights = new int[candidates.Count];
            for (int i = 0; i < candidates.Count; i++) weights[i] = candidates[i].weight > 0 ? candidates[i].weight : 1;
            int picked = TileMask.PickWeightedIndex(TileMask.CellHash(roomId, x, y, shape == TileShape.Solid ? 0 : (int)shape), weights);
            return candidates[picked].tile;
        }
        public IReadOnlyList<AutoRuleEntry> ResolveAutoRules(string material)
        {
            if (autoRuleIndex == null)
            {
                autoRuleIndex = new Dictionary<string, List<AutoRuleEntry>>(StringComparer.Ordinal);
                foreach (var rule in autoRules)
                {
                    if (!rule.enabled || !rule.sprite) continue;
                    if (!autoRuleIndex.TryGetValue(rule.material, out var list)) { list = new List<AutoRuleEntry>(); autoRuleIndex[rule.material] = list; }
                    list.Add(rule);
                }
            }
            return autoRuleIndex.TryGetValue(material, out var rules) ? rules : Array.Empty<AutoRuleEntry>();
        }
        public Sprite ResolveObject(string definition)
        {
            if (objectIndex == null) { objectIndex = new Dictionary<string, Sprite>(StringComparer.OrdinalIgnoreCase); foreach (var entry in objects) objectIndex[entry.definition] = entry.sprite; }
            return objectIndex.TryGetValue(definition, out Sprite sprite) ? sprite : null;
        }
    }
}
