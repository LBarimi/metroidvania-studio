@tool
extends EditorImportPlugin
const Loader = preload("room-loader.gd")

func _get_importer_name() -> String:
    return "metroidvania_studio.map"

func _get_visible_name() -> String:
    return "Metroidvania Studio Map"

func _get_recognized_extensions() -> PackedStringArray:
    return PackedStringArray(["mvmap"])

func _get_save_extension() -> String:
    return "scn"

func _get_resource_type() -> String:
    return "PackedScene"

func _get_preset_count() -> int:
    return 1

func _get_preset_name(preset_index: int) -> String:
    return "World"

func _get_import_options(path: String, preset_index: int) -> Array[Dictionary]:
    return [
        {"name": "room_id", "default_value": ""},
        {"name": "catalog_relative_path", "default_value": ""},
        {"name": "resource_root_relative_path", "default_value": ""}
    ]

func _get_option_visibility(path: String, option_name: StringName, options: Dictionary) -> bool:
    return true

func _locate_workspace(abs_map: String, catalog_override: String, resource_override: String) -> Dictionary:
    var base_dir := abs_map.get_base_dir()
    var has_cat := not catalog_override.strip_edges().is_empty()
    var has_res := not resource_override.strip_edges().is_empty()
    if has_cat or has_res:
        var cp := base_dir.path_join(catalog_override.strip_edges()).simplify_path() if has_cat else ""
        var rr := base_dir.path_join(resource_override.strip_edges()).simplify_path() if has_res else ""
        if not has_cat and has_res:
            var studio_cat := rr.path_join(".studio/catalog.json")
            cp = studio_cat if FileAccess.file_exists(studio_cat) else rr.path_join("catalog.json")
        elif has_cat and not has_res:
            var cat_dir := cp.get_base_dir()
            rr = cat_dir.get_base_dir() if cat_dir.get_file() == ".studio" else cat_dir
        if FileAccess.file_exists(cp) and DirAccess.dir_exists_absolute(rr):
            return {"catalog": cp, "root": rr}
    var cur := base_dir
    for _depth in range(6):
        var studio_cat := cur.path_join(".studio/catalog.json")
        var flat_cat := cur.path_join("catalog.json")
        if FileAccess.file_exists(studio_cat): return {"catalog": studio_cat, "root": cur}
        if FileAccess.file_exists(flat_cat): return {"catalog": flat_cat, "root": cur}
        var parent := cur.get_base_dir()
        if parent == cur or parent.is_empty(): break
        cur = parent
    return {}

func _import(source_file: String, save_path: String, options: Dictionary, platform_variants: Array[String], gen_files: Array[String]) -> Error:
    var abs_map := ProjectSettings.globalize_path(source_file)
    var ws := _locate_workspace(abs_map, str(options.get("catalog_relative_path", "")), str(options.get("resource_root_relative_path", "")))
    if ws.is_empty():
        push_error("Metroidvania Studio: Could not locate .studio/catalog.json or catalog.json near " + source_file)
        return ERR_FILE_NOT_FOUND
    var loader = Loader.new()
    var room_id := str(options.get("room_id", "")).strip_edges()
    var root: Node2D = loader.load_world(abs_map, ws.catalog, ws.root) if room_id.is_empty() else loader.load_room(abs_map, ws.catalog, ws.root, room_id)
    if root == null:
        push_error("Metroidvania Studio: " + loader.error)
        return ERR_INVALID_DATA
    var packed := PackedScene.new()
    var err := packed.pack(root)
    root.free()
    if err != OK: return err
    return ResourceSaver.save(packed, save_path + "." + _get_save_extension())
