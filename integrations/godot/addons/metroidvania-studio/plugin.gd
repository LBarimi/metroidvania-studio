@tool
extends EditorPlugin
const Loader = preload("room-loader.gd")
const MapImporter = preload("map-import-plugin.gd")
var map_importer: EditorImportPlugin
var panel: VBoxContainer
var picker: EditorFileDialog
var map_path := ""
var catalog_path := ""
var resources := ""
var pixel_display: CheckBox
var follow_edits: CheckBox
var server_url_edit: LineEdit
var poll_timer: Timer
var http: HTTPRequest
var last_live_revision := -1
var last_doc_revision := -1
var last_catalog_revision := -1
var last_live_instance := ""
var last_live_document: Dictionary = {}
var last_live_catalog: Dictionary = {}
var loaded_world := false
var rooms: OptionButton
var status: Label
var room_ids: Array[String] = []

func _enter_tree() -> void:
    set_force_draw_over_forwarding_enabled()
    map_importer = MapImporter.new()
    add_import_plugin(map_importer)
    panel = VBoxContainer.new()
    panel.name = "Metroidvania Studio"
    for entry in [["1. Map JSON", 0], ["2. Catalog JSON", 1], ["3. Resource folder", 2]]:
        var button := Button.new()
        button.text = entry[0]
        var kind: int = entry[1]
        button.pressed.connect(func(): choose(kind))
        panel.add_child(button)
    rooms = OptionButton.new()
    panel.add_child(rooms)
    pixel_display = CheckBox.new()
    pixel_display.text = "Configure pixel-perfect display"
    pixel_display.tooltip_text = "Use the map resolution with integer viewport scaling."
    pixel_display.button_pressed = true
    panel.add_child(pixel_display)
    var load_button := Button.new()
    load_button.text = "Import / Reload room"
    load_button.pressed.connect(import_room)
    panel.add_child(load_button)
    var world_button := Button.new()
    world_button.text = "Import entire world"
    world_button.pressed.connect(import_world)
    panel.add_child(world_button)
    server_url_edit = LineEdit.new()
    server_url_edit.text = "http://127.0.0.1:18765"
    server_url_edit.placeholder_text = "http://127.0.0.1:18765"
    panel.add_child(server_url_edit)
    follow_edits = CheckBox.new()
    follow_edits.text = "Follow web edits"
    follow_edits.toggled.connect(func(on):
        if on: poll_timer.start()
        else: poll_timer.stop()
    )
    panel.add_child(follow_edits)
    status = Label.new()
    status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    status.custom_minimum_size.x = 210
    status.text = "Select the map JSON, catalog JSON and resource folder. Texture paths in the catalog are relative to that folder."
    panel.add_child(status)
    http = HTTPRequest.new()
    http.request_completed.connect(_on_live_response)
    panel.add_child(http)
    poll_timer = Timer.new()
    poll_timer.wait_time = 2.0
    poll_timer.timeout.connect(_poll_live_studio)
    panel.add_child(poll_timer)
    add_control_to_dock(DOCK_SLOT_RIGHT_UL, panel)

func _exit_tree() -> void:
    if is_instance_valid(poll_timer): poll_timer.stop()
    if is_instance_valid(http): http.cancel_request()
    if map_importer != null:
        remove_import_plugin(map_importer)
        map_importer = null
    if is_instance_valid(picker): picker.queue_free()
    remove_control_from_docks(panel)
    panel.queue_free()

func choose(kind: int) -> void:
    if is_instance_valid(picker): picker.queue_free()
    picker = EditorFileDialog.new()
    picker.access = EditorFileDialog.ACCESS_FILESYSTEM
    picker.file_mode = EditorFileDialog.FILE_MODE_OPEN_DIR if kind == 2 else EditorFileDialog.FILE_MODE_OPEN_FILE
    if kind != 2: picker.add_filter("*.json", "JSON")
    get_editor_interface().get_base_control().add_child(picker)
    if kind == 2:
        picker.dir_selected.connect(func(value): resources = value; status.text = "Resource folder selected.")
    else:
        picker.file_selected.connect(func(value):
            if kind == 0:
                map_path = value
                var loader = Loader.new()
                var document: Dictionary = loader.read_json(value)
                rooms.clear()
                room_ids.clear()
                for room in document.get("rooms", []):
                    rooms.add_item(str(room.get("name", room.get("id", ""))))
                    room_ids.append(str(room.get("id", "")))
                status.text = loader.error if not loader.error.is_empty() else "Map selected."
            else:
                catalog_path = value
                status.text = "Catalog selected."
        )
    picker.popup_centered_ratio(0.65)

func import_room() -> void:
    if map_path.is_empty() or catalog_path.is_empty() or resources.is_empty() or rooms.selected < 0:
        status.text = "Select all three inputs and a room."
        return
    var loader = Loader.new()
    var root: Node2D = loader.load_room(map_path, catalog_path, resources, room_ids[rooms.selected])
    if root == null:
        status.text = loader.error
        return
    var folder := "res://metroidvania-studio-imports"
    DirAccess.make_dir_recursive_absolute(folder)
    # Stable opaque ID hash prevents room names from becoming filesystem paths.
    var output := folder.path_join(room_ids[rooms.selected].sha256_text().substr(0,24) + ".tscn")
    var scene := PackedScene.new()
    var result := scene.pack(root)
    if result == OK: result = ResourceSaver.save(scene, output)
    var reference: Vector2i = root.get_meta("reference_resolution", Vector2i(320, 180))
    root.free()
    if result != OK:
        status.text = "Could not save the imported scene."
        return
    if pixel_display.button_pressed and configure_pixel_display(reference) != OK:
        status.text = "Room saved, but display settings could not be saved."
        return
    get_editor_interface().get_resource_filesystem().scan()
    if output in get_editor_interface().get_open_scenes():
        get_editor_interface().reload_scene_from_path(output)
    else:
        get_editor_interface().open_scene_from_path(output)
    loaded_world = false
    status.text = "Room saved. Textures and collision are embedded."

func import_world() -> void:
    if map_path.is_empty() or catalog_path.is_empty() or resources.is_empty():
        status.text = "Select all three inputs first."
        return
    var loader = Loader.new()
    var root: Node2D = loader.load_world(map_path, catalog_path, resources)
    if root == null:
        status.text = loader.error
        return
    var folder := "res://metroidvania-studio-imports"
    DirAccess.make_dir_recursive_absolute(folder)
    var output := folder.path_join("world-" + map_path.sha256_text().substr(0, 16) + ".tscn")
    var scene := PackedScene.new()
    var result := scene.pack(root)
    if result == OK: result = ResourceSaver.save(scene, output)
    var reference: Vector2i = root.get_meta("reference_resolution", Vector2i(320, 180))
    root.free()
    if result != OK:
        status.text = "Could not save the imported world scene."
        return
    if pixel_display.button_pressed and configure_pixel_display(reference) != OK:
        status.text = "World saved, but display settings could not be saved."
        return
    get_editor_interface().get_resource_filesystem().scan()
    if output in get_editor_interface().get_open_scenes():
        get_editor_interface().reload_scene_from_path(output)
    else:
        get_editor_interface().open_scene_from_path(output)
    loaded_world = true
    status.text = "World saved with all rooms and shared TriggerManager."

func _poll_live_studio() -> void:
    if http.get_http_client_status() != HTTPClient.STATUS_DISCONNECTED: return
    var base := server_url_edit.text.strip_edges().trim_suffix("/")
    var regex := RegEx.new()
    regex.compile("^http://(?:127\\.0\\.0\\.1|localhost):\\d+$")
    if regex.search(base) == null:
        status.text = "Live sync requires a loopback HTTP URL."
        return
    var query := ""
    if not last_live_instance.is_empty():
        query = "?since=%d&instanceId=%s&documentRevision=%d&catalogRevision=%d" % [
            last_live_revision, last_live_instance.uri_encode(), last_doc_revision, last_catalog_revision
        ]
    http.request(base + "/api/state" + query)

func _on_live_response(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
    if result != HTTPRequest.RESULT_SUCCESS or response_code == 204: return
    if response_code != 200:
        status.text = "Live studio returned HTTP %d." % response_code
        return
    var parsed = JSON.parse_string(body.get_string_from_utf8())
    if not parsed is Dictionary: return
    var rev := int(parsed.get("revision", -1))
    var doc_rev := int(parsed.get("documentRevision", rev))
    var cat_rev := int(parsed.get("catalogRevision", rev))
    var inst := str(parsed.get("instanceId", ""))
    var content_changed := inst != last_live_instance or doc_rev != last_doc_revision or cat_rev != last_catalog_revision
    if inst != last_live_instance:
        last_live_document = {}
        last_live_catalog = {}
    if parsed.get("document") is Dictionary:
        last_live_document = parsed["document"]
        _sync_room_dropdown(last_live_document)
    if parsed.get("catalog") is Dictionary:
        last_live_catalog = parsed["catalog"]
    last_live_instance = inst
    last_live_revision = rev
    last_doc_revision = doc_rev
    last_catalog_revision = cat_rev
    if not content_changed: return
    if resources.is_empty(): return
    if not last_live_document.is_empty():
        var live_catalog: Dictionary = last_live_catalog
        if live_catalog.is_empty() and not catalog_path.is_empty():
            var cat_loader = Loader.new()
            live_catalog = cat_loader.read_json(catalog_path)
        if not live_catalog.is_empty():
            _import_live_data(last_live_document, live_catalog)
            return
    if not map_path.is_empty() and not catalog_path.is_empty():
        import_world() if loaded_world else import_room()

func _sync_room_dropdown(document: Dictionary) -> void:
    var current_id: String = room_ids[rooms.selected] if (rooms.selected >= 0 and rooms.selected < room_ids.size()) else ""
    rooms.clear()
    room_ids.clear()
    var next_index := 0
    for room in document.get("rooms", []):
        if not room is Dictionary: continue
        var rid := str(room.get("id", ""))
        rooms.add_item(str(room.get("name", rid)))
        room_ids.append(rid)
        if rid == current_id:
            next_index = room_ids.size() - 1
    if room_ids.size() > 0:
        rooms.select(next_index)

func _import_live_data(document: Dictionary, catalog: Dictionary) -> void:
    var loader = Loader.new()
    var root: Node2D = null
    var output := ""
    var folder := "res://metroidvania-studio-imports"
    DirAccess.make_dir_recursive_absolute(folder)
    if loaded_world or rooms.selected < 0 or rooms.selected >= room_ids.size():
        root = loader.build_world_from_data(document, catalog, resources)
        var key: String = map_path if not map_path.is_empty() else str(document.get("name", "live"))
        output = folder.path_join("world-" + key.sha256_text().substr(0, 16) + ".tscn")
    else:
        var rid := room_ids[rooms.selected]
        root = loader.build_room_from_data(document, catalog, resources, rid)
        output = folder.path_join(rid.sha256_text().substr(0, 24) + ".tscn")
    if root == null:
        status.text = loader.error
        return
    var scene := PackedScene.new()
    var result := scene.pack(root)
    if result == OK: result = ResourceSaver.save(scene, output)
    var reference: Vector2i = root.get_meta("reference_resolution", Vector2i(320, 180))
    root.free()
    if result != OK:
        status.text = "Could not save the live-synced scene."
        return
    if pixel_display.button_pressed:
        configure_pixel_display(reference)
    get_editor_interface().get_resource_filesystem().scan()
    if output in get_editor_interface().get_open_scenes():
        get_editor_interface().reload_scene_from_path(output)
    else:
        get_editor_interface().open_scene_from_path(output)
    status.text = "Live synced from web studio (rev %d)." % last_doc_revision

func configure_pixel_display(reference: Vector2i) -> Error:
    ProjectSettings.set_setting("display/window/size/viewport_width", reference.x)
    ProjectSettings.set_setting("display/window/size/viewport_height", reference.y)
    ProjectSettings.set_setting("display/window/stretch/mode", "viewport")
    ProjectSettings.set_setting("display/window/stretch/aspect", "keep")
    ProjectSettings.set_setting("display/window/stretch/scale_mode", "integer")
    ProjectSettings.set_setting("rendering/anti_aliasing/quality/msaa_2d", 0)
    return ProjectSettings.save()

func _forward_canvas_force_draw_over_viewport(overlay: Control) -> void:
    var root = get_editor_interface().get_edited_scene_root()
    if root: draw_room_outlines(root, overlay)

func draw_room_outlines(node: Node, overlay: Control) -> void:
    if node is Node2D and node.has_meta("room"):
        if not node.is_visible_in_tree(): return
        var room: Dictionary = node.get_meta("room")
        var unit := 16.0 / maxf(1.0, float(node.get_meta("ppu", 16)))
        var width := float(room.get("width", 0)) * unit
        var height := float(room.get("height", 0)) * unit
        if width <= 0 or height <= 0: return
        var transform: Transform2D = get_editor_interface().get_editor_viewport_2d().global_canvas_transform * node.get_global_transform_with_canvas()
        var corners := PackedVector2Array()
        for corner in [Vector2.ZERO, Vector2(width, 0), Vector2(width, -height), Vector2(0, -height), Vector2.ZERO]:
            corners.append(transform * corner)
        overlay.draw_polyline(corners, Color.WHITE, 2.0, false)
        return
    for child in node.get_children(): draw_room_outlines(child, overlay)
