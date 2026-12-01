# Game Preview

## Play a room

Select a room and press the green play button in **Map editor** or **Edit minimap**. Sample Man starts at a clear **Spawn** marker in that room, or at a repeatable open spot if the room has no usable marker. The camera follows the player and uses the resolution and PPU from the Map editor toolbar. If the room fits inside the frame on either axis, it stays centered on that axis. The upper-right minimap focuses on your current room and its surroundings. Press **M** to pause and open the full minimap. Press **Esc** to close it and resume. Switch back to **Map editor** to keep playing in the editor canvas.

![Play through rooms with parallax backgrounds, open the full minimap, and continue through portals in Map editor](assets/play-your-world.gif)

Use **←/→** to walk, **Shift** to run, and **Space** to jump. Use **↑/↓** to climb. On a ladder, hold **←/→** and press **Space** to jump off in that direction. Keep holding **↑** during a straight jump to grab the ladder again at the top of the jump. Descending onto a platform releases the ladder. **↓+Space** drops through one-way platforms. While standing still in **Game screen**, hold **↑/↓** to look higher or lower. Outside the full minimap, press **Esc** or use the red stop button at the top to end play. The play session leaves the map and its Undo history intact.

Walk toward a linked side exit or hold **↑/↓** at a linked shaft exit to cross into the adjoining room. Matching portals in older maps also work when their openings line up across a shared edge. Touch a **Respawn point** to set your checkpoint. Press **Enter** to return to the last checkpoint you touched, even if it is in another room. Before reaching a checkpoint, **Enter** returns you to your starting position.

## Editing preview

Game Preview sits in the upper-right corner of the map canvas. It shows the selected room using the map's PPU and reference resolution while you continue editing. Tile strokes appear before you release the mouse. Other rooms, the editing grid, room borders and selection handles are hidden in Preview.

- Use **−** to collapse the window and **+** to expand it.
- Use the square button to maximize Preview within the map canvas. Press it again or **Esc** to restore its size.
- Select **Game camera** in the left Tools panel to show a white camera frame and central crosshair in the active room. Drag anywhere inside that frame to move the camera; the pointer becomes a hand and Preview follows immediately.
- Turn on **Always show game camera** beside **Frame room** to keep the frame visible while painting or using other tools. This viewing preference is remembered locally; the frame does not intercept those tools.
- Drag the room's title strip to move it, or its outer handles to resize it, with any tool selected, including Game camera. Locked rooms remain protected.
- Drag inside Preview to move the camera. Choose **Center camera on room** or press **F** while Preview has focus to return the camera to the selected room's center.
- **Pixel Perfect** snaps camera movement to source-pixel steps. Uncheck it for smooth movement in both Preview and the white camera frame. It starts checked and remembers your choice in this browser.
- Change **PPU** or **Resolution** in the main toolbar. Preview updates automatically. Source tiles remain 16 pixels wide, so changing PPU changes world units rather than the number of tiles in a fixed pixel resolution.

Preview preserves the full camera aspect ratio. It uses integer magnification when space allows and nearest-neighbor reduction when the reference resolution exceeds the window size. Maximize it to inspect more detail. Panning or maximizing Preview leaves your editing camera unchanged.

Selecting another room starts Preview at that room's lower-left corner. Collapsing it or switching to the minimap pauses its rendering. The collapsed setting is remembered on this browser. Preview does not run game logic or simulate a player.

Held tile strokes update Preview once per animation frame. At native or integer magnification with Pixel Perfect enabled, only changed regions and their neighboring tiles are redrawn. Reduced or smooth views reuse the full-frame rendering path to preserve pixel edges. Camera, room, texture and viewport changes refresh the whole view.

The camera stops at the room edges in either mode. If a room is narrower or shorter than the camera, that axis stays at the room's left or bottom edge. The editor clips the white box to the room; Preview keeps the full resolution and shows empty space to the right or above it.

Camera positioning is a local viewing aid and does not modify map JSON or Undo history. Choose another tool or press **Esc** to leave Game camera. It is available on every layer, including locked layers and rooms. Resizing a room or changing resolution clamps the camera to the updated bounds.
