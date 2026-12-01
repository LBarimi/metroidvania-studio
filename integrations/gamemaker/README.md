# GameMaker integration

GameMaker (GML, 2023.2+ / 2024+ struct syntax) integration for Metroidvania Studio map format v2.

Installation guides: [한국어](../../engine-packages/gamemaker/INSTALL_KR.txt) · [English](../../engine-packages/gamemaker/INSTALL_EN.txt) · [日本語](../../engine-packages/gamemaker/INSTALL_JP.txt) · [简体中文](../../engine-packages/gamemaker/INSTALL_CN.txt) · [繁體中文](../../engine-packages/gamemaker/INSTALL_TW.txt) · [Русский](../../engine-packages/gamemaker/INSTALL_RU.txt).

## Quick start

1. Extract `engine-packages/gamemaker/metroidvania-studio.zip`.
2. Add the three GML scripts under `scripts/` (`scr_ms_trigger_events.gml`, `scr_ms_trigger_manager.gml`, `scr_ms_loader.gml`) into your GameMaker project's Scripts folder.
3. Place your exported `Maps/world.map.json`, `.studio/catalog.json`, and `Textures/` inside GameMaker's `datafiles/` (Included Files).
4. Load a single room or the entire world in Create event:

```gml
world = ms_load_world("Maps/world.map.json", ".studio/catalog.json", "");
current_room = world.rooms[0];
world.triggers.on_triggered = function(info) {
    show_debug_message("Trigger " + string(info.event) + ": " + info.description);
};
```

5. Draw in Draw event and free sprites in Clean Up event:

```gml
// Draw event
ms_draw_room(current_room, 0, 0);

// Clean Up event
ms_destroy_world(world);
```

## Features

- Full map format v2 validation (16x16 tiles, 47-tile autotiling, slopes, layer groups)
- Deterministic weighted tile variants and 3x3 auto-layer decoration rules matching the web editor
- Multi-room world loading with `ms_find_room`, `ms_find_portal_target`, and shared `ms_trigger_manager` (`Trigger001`–`Trigger200`)
- Traversal helpers: `ms_is_climbable(room_data, tx, ty)` and `ms_find_floor_landing(room_data, px, py, nx, ny, drop_through)`
- Portable relative texture resolution with sprite caching and clean disposal (`ms_destroy_room` / `ms_destroy_world`)
