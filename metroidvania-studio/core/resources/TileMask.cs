using System;
using System.Collections.Generic;
using MetroidvaniaStudio.Primitives;

namespace MetroidvaniaStudio
{
    /// <summary>Eight-neighbor blob masks, with corner bits gated by their two sides.</summary>
    public static class TileMask
    {
        public const int N = 1;
        public const int NE = 2;
        public const int E = 4;
        public const int SE = 8;
        public const int S = 16;
        public const int SW = 32;
        public const int W = 64;
        public const int NW = 128;

        public static int Normalize(int mask)
        {
            mask &= 255;
            if ((mask & (N | E)) != (N | E)) mask &= ~NE;
            if ((mask & (E | S)) != (E | S)) mask &= ~SE;
            if ((mask & (S | W)) != (S | W)) mask &= ~SW;
            if ((mask & (W | N)) != (W | N)) mask &= ~NW;
            return mask;
        }

        public static int[] GetValidMasks()
        {
            var masks = new List<int>(47);
            for (int mask = 0; mask < 256; mask++)
            {
                if (Normalize(mask) == mask)
                    masks.Add(mask);
            }
            return masks.ToArray();
        }

        /// <summary>
        /// Cardinal connections require a full shared side. Diagonal connections
        /// require a shared corner; Normalize subsequently gates them by the sides.
        /// </summary>
        public static bool Connects(TileShape center, TileShape neighbor, Vector2Int offset)
        {
            if (offset.x < -1 || offset.x > 1 || offset.y < -1 || offset.y > 1)
                return false;
            if (offset.x == 0 && offset.y == 0)
                return false;

            if (offset.x != 0 && offset.y != 0)
                return HasCorner(center, offset.x, offset.y) && HasCorner(neighbor, -offset.x, -offset.y);

            return HasSide(center, offset.x, offset.y) && HasSide(neighbor, -offset.x, -offset.y);
        }

        /// <summary>Counter-clockwise vertices centered on a one-unit cell.</summary>
        public static Vector2[] GetPolygon(TileShape shape)
        {
            var bottomLeft = new Vector2(-0.5f, -0.5f);
            var bottomRight = new Vector2(0.5f, -0.5f);
            var topRight = new Vector2(0.5f, 0.5f);
            var topLeft = new Vector2(-0.5f, 0.5f);
            switch (shape)
            {
                case TileShape.Solid: return new[] { bottomLeft, bottomRight, topRight, topLeft };
                case TileShape.BottomLeft: return new[] { bottomLeft, bottomRight, topLeft };
                case TileShape.BottomRight: return new[] { bottomLeft, bottomRight, topRight };
                case TileShape.TopLeft: return new[] { bottomLeft, topRight, topLeft };
                case TileShape.TopRight: return new[] { bottomRight, topRight, topLeft };
                default: throw new ArgumentOutOfRangeException(nameof(shape), shape, "Unknown tile shape.");
            }
        }

        private static bool HasSide(TileShape shape, int x, int y)
        {
            switch (shape)
            {
                case TileShape.Solid: return true;
                case TileShape.BottomLeft: return x < 0 || y < 0;
                case TileShape.BottomRight: return x > 0 || y < 0;
                case TileShape.TopLeft: return x < 0 || y > 0;
                case TileShape.TopRight: return x > 0 || y > 0;
                default: return false;
            }
        }

        private static bool HasCorner(TileShape shape, int x, int y)
        {
            switch (shape)
            {
                case TileShape.Solid: return true;
                case TileShape.BottomLeft: return x < 0 || y < 0;
                case TileShape.BottomRight: return x > 0 || y < 0;
                case TileShape.TopLeft: return x < 0 || y > 0;
                case TileShape.TopRight: return x > 0 || y > 0;
                default: return false;
            }
        }

        private static readonly int[] PatternBits = { NW, N, NE, W, -1, E, SW, S, SE };

        /// <summary>Deterministic 32-bit FNV-1a hash shared across editor and engine importers.</summary>
        public static uint CellHash(string roomId, int x, int y, int salt = 0)
        {
            unchecked
            {
                uint hash = 2166136261u;
                if (!string.IsNullOrEmpty(roomId))
                {
                    for (int i = 0; i < roomId.Length; i++)
                    {
                        hash ^= (byte)(roomId[i] & 0xFF);
                        hash *= 16777619u;
                    }
                }
                hash ^= (uint)(x * 73856093);
                hash *= 16777619u;
                hash ^= (uint)(y * 19349663);
                hash *= 16777619u;
                hash ^= (uint)(salt * 83492791);
                hash *= 16777619u;
                return hash;
            }
        }

        public static int PickWeightedIndex(uint hash, IReadOnlyList<int> weights)
        {
            if (weights == null || weights.Count <= 1) return 0;
            long total = 0;
            for (int i = 0; i < weights.Count; i++) total += weights[i] > 0 ? weights[i] : 1;
            if (total <= 0) return 0;
            long roll = hash % total;
            long cursor = 0;
            for (int i = 0; i < weights.Count; i++)
            {
                cursor += weights[i] > 0 ? weights[i] : 1;
                if (roll < cursor) return i;
            }
            return weights.Count - 1;
        }

        /// <summary>
        /// Matches a 9-character 3x3 pattern (NW,N,NE, W,C,E, SW,S,SE) against an 8-neighbor bitmask.
        /// '1' requires a filled neighbor, '0' requires an empty neighbor, '?' or '.' matches anything.
        /// </summary>
        public static bool MatchesPattern(int rawMask, string pattern)
        {
            if (string.IsNullOrEmpty(pattern) || pattern.Length != 9) return false;
            for (int i = 0; i < 9; i++)
            {
                char expected = pattern[i];
                if (expected == '?' || expected == '.') continue;
                if (expected != '1' && expected != '0') return false;
                bool filled = PatternBits[i] < 0 ? true : (rawMask & PatternBits[i]) != 0;
                if (expected == '1' && !filled) return false;
                if (expected == '0' && filled) return false;
            }
            return true;
        }
    }
}
