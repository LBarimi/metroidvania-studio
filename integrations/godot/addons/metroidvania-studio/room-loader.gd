@tool
extends RefCounted
const RoomView = preload("room-view.gd")
const OFFSETS = [Vector2i(0, 1), Vector2i(1, 1), Vector2i(1, 0), Vector2i(1, -1), Vector2i(0, -1), Vector2i(-1, -1), Vector2i(-1, 0), Vector2i(-1, 1)]
var error: String = ""

func read_json(path: String) -> Dictionary:
    error = ""
    var file := FileAccess.open(path, FileAccess.READ)
    if file == null or file.get_length() > 32 * 1024 * 1024:
        error = "Cannot read JSON, or the file exceeds 32 MiB."
        return {}
    var parser := JSON.new()
    if parser.parse(file.get_as_text().trim_prefix("\ufeff")) != OK or not parser.data is Dictionary:
        error = "Invalid JSON document."
        return {}
    return parser.data

static func normalize_mask(mask: int) -> int:
    if mask & 5 != 5: mask &= ~2
    if mask & 20 != 20: mask &= ~8
    if mask & 80 != 80: mask &= ~32
    if mask & 65 != 65: mask &= ~128
    return mask & 255

static func has_edge(shape: int, offset: Vector2i) -> bool:
    match shape:
        0: return true
        1: return offset.x < 0 or offset.y < 0
        2: return offset.x > 0 or offset.y < 0
        3: return offset.x < 0 or offset.y > 0
        4: return offset.x > 0 or offset.y > 0
    return false

static func polygon(shape: int) -> PackedVector2Array:
    match shape:
        0: return PackedVector2Array([Vector2(0,0), Vector2(1,0), Vector2(1,1), Vector2(0,1)])
        1: return PackedVector2Array([Vector2(0,0), Vector2(1,0), Vector2(0,1)])
        2: return PackedVector2Array([Vector2(0,0), Vector2(1,0), Vector2(1,1)])
        3: return PackedVector2Array([Vector2(0,0), Vector2(1,1), Vector2(0,1)])
        4: return PackedVector2Array([Vector2(1,0), Vector2(1,1), Vector2(0,1)])
    return PackedVector2Array()

static func cell_hash(room_id: String, x: int, y: int, salt: int = 0) -> int:
    var h: int = 2166136261
    for i in range(room_id.length()):
        h = ((h ^ (room_id.unicode_at(i) & 0xFF)) * 16777619) & 0xFFFFFFFF
    h = ((h ^ ((x * 73856093) & 0xFFFFFFFF)) * 16777619) & 0xFFFFFFFF
    h = ((h ^ ((y * 19349663) & 0xFFFFFFFF)) * 16777619) & 0xFFFFFFFF
    h = ((h ^ ((salt * 83492791) & 0xFFFFFFFF)) * 16777619) & 0xFFFFFFFF
    return h

static func pick_weighted_index(h: int, weights: Array) -> int:
    if weights.size() <= 1: return 0
    var total := 0
    for w in weights: total += max(1, int(w))
    if total <= 0: return 0
    var roll := h % total
    var cursor := 0
    for i in range(weights.size()):
        cursor += max(1, int(weights[i]))
        if roll < cursor: return i
    return weights.size() - 1

static func matches_pattern(raw_mask: int, pattern: String) -> bool:
    if pattern.length() != 9: return false
    var bits := [128, 1, 2, 64, -1, 4, 32, 16, 8]
    for i in range(9):
        var ch := pattern.substr(i, 1)
        if ch == "?" or ch == ".": continue
        var filled: bool = true if bits[i] < 0 else ((raw_mask & bits[i]) != 0)
        if ch == "1" and not filled: return false
        if ch == "0" and filled: return false
    return true

func visible(group_id: String, groups: Dictionary) -> bool:
    var seen := {}
    while not group_id.is_empty():
        if seen.has(group_id) or not groups.has(group_id):
            error = "Missing or cyclic layer group."
            return false
        seen[group_id] = true
        var group: Dictionary = groups[group_id]
        if not group.get("visible", true): return false
        group_id = group.get("parentId", "")
    return true

func surface(sprite: Dictionary, resource_root: String, cache: Dictionary, points: PackedVector2Array, unit_uv: PackedVector2Array) -> Dictionary:
    var asset: String = sprite.get("asset", "")
    if asset.is_empty() or asset.is_absolute_path() or asset.contains(":") or asset.contains("\\") or asset.split("/").has("..") or asset.split("/").has("."):
        error = "Resource paths must be relative and remain inside the resource directory."
        return {}
    var directory := DirAccess.open(resource_root)
    if directory == null:
        error = "Cannot open the resource directory."
        return {}
    var accumulated := ""
    for part in asset.split("/"):
        accumulated = accumulated.path_join(part)
        if directory.is_link(accumulated):
            error = "Resource symlinks are not supported."
            return {}
    if not cache.has(asset):
        var image := Image.load_from_file(resource_root.path_join(asset))
        if image == null or image.is_empty() or image.get_width() > 16384 or image.get_height() > 16384:
            error = "Missing or unsupported texture: " + asset
            return {}
        cache[asset] = ImageTexture.create_from_image(image)
    var texture: Texture2D = cache[asset]
    var x: int = sprite.get("x", 0)
    var y: int = sprite.get("y", 0)
    var w: int = sprite.get("width", 16)
    var h: int = sprite.get("height", 16)
    if x < 0 or y < 0 or w < 1 or h < 1 or x + w > texture.get_width() or y + h > texture.get_height():
        error = "Sprite rectangle is outside the texture."
        return {}
    var uv := PackedVector2Array()
    for point in unit_uv:
        uv.append(Vector2((x + point.x * w) / texture.get_width(), 1.0 - (y + point.y * h) / texture.get_height()))
    return {"points": points, "uv": uv, "texture": texture}

func fail(root: Node, message: String) -> Node2D:
    error = message
    root.free()
    return null

func load_room(map_path: String, catalog_path: String, resource_root: String, room_id: String = "") -> Node2D:
    var document := read_json(map_path)
    if document.is_empty(): return null
    var catalog := read_json(catalog_path)
    if catalog.is_empty(): return null
    return build_room_from_data(document, catalog, resource_root, room_id)

func build_room_from_data(document: Dictionary, catalog: Dictionary, resource_root: String, room_id: String = "") -> Node2D:
    error = ""
    if document.is_empty() or catalog.is_empty():
        error = "Document and catalog data are required."
        return null
    return _build_room_parsed(document, catalog, resource_root, room_id, {})

func _build_room_parsed(document: Dictionary, catalog: Dictionary, resource_root: String, room_id: String, cache: Dictionary) -> Node2D:
    if int(document.get("formatVersion", 0)) not in [1, 2] or document.get("tileSize", 0) != 16:
        error = "Unsupported map format or tile size."
        return null
    var rooms = document.get("rooms", [])
    if not rooms is Array or rooms.is_empty() or rooms.size() > 1024:
        error = "Invalid room list."
        return null
    var room: Dictionary = {}
    var ids := {}
    var placed_ids := {}
    for item in rooms:
        if not item is Dictionary or str(item.get("id", "")).is_empty() or ids.has(item.id):
            error = "Invalid or duplicate room ID."
            return null
        ids[item.id] = true
        if not item.get("objects", []) is Array:
            error = "Invalid object list."
            return null
        for object in item.get("objects", []):
            if not object is Dictionary or str(object.get("id", "")).strip_edges().is_empty() or placed_ids.has(object.id):
                error = "Duplicate or empty placed object ID."
                return null
            placed_ids[object.id] = true
        if item.id == room_id or (room_id.is_empty() and room.is_empty()): room = item
    if room.is_empty():
        error = "Room ID was not found."
        return null
    var width: int = room.get("width", 0)
    var height: int = room.get("height", 0)
    if width < 1 or height < 1 or width > 1024 or height > 1024:
        error = "Room dimensions must be between 1 and 1024."
        return null
    var camera: Dictionary = catalog.get("camera", {}) if catalog.get("camera") is Dictionary else {}
    var ppu: int = camera.get("ppu", 16)
    var reference := Vector2i(camera.get("referenceWidth", 320), camera.get("referenceHeight", 180))
    for property in document.get("properties", []):
        var key: String = property.get("key", "")
        if key.begins_with("metroidvaniaStudio.camera."):
            var value := str(property.get("value", ""))
            if not value.is_valid_int():
                error = "Invalid camera property."
                return null
            match key:
                "metroidvaniaStudio.camera.ppu": ppu = value.to_int()
                "metroidvaniaStudio.camera.width": reference.x = value.to_int()
                "metroidvaniaStudio.camera.height": reference.y = value.to_int()
    if ppu < 1 or ppu > 8192 or reference.x < 1 or reference.y < 1 or reference.x > 16384 or reference.y > 16384:
        error = "Invalid camera profile."
        return null
    var unit := 16.0 / ppu
    var root := Node2D.new()
    root.name = "MetroidvaniaStudioRoom"
    root.position = Vector2(room.get("x", 0), -room.get("y", 0)) * unit
    root.set_meta("room", room)
    root.set_meta("document", document)
    root.set_meta("ppu", ppu)
    root.set_meta("reference_resolution", reference)
    var groups := {}
    for group in document.get("layerGroups", []):
        if groups.has(group.get("id", "")): return fail(root, "Duplicate layer group.")
        groups[group.get("id", "")] = group
    var materials := {}
    var definitions := {}
    for material in catalog.get("materials", []): materials[material.id] = material
    for definition in catalog.get("objects", []): definitions[str(definition.id).to_lower()] = definition
    var body := StaticBody2D.new()
    body.name = "TerrainCollision"
    root.add_child(body)
    body.owner = root
    for layer in ["background", "foreground"]:
        var view = RoomView.new()
        view.name = layer.capitalize()
        view.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
        view.z_index = -20 if layer == "background" else 0
        root.add_child(view)
        view.owner = root
        var cells := {}
        for cell in room.get(layer, []):
            var pos := Vector2i(cell.get("x", 0), cell.get("y", 0))
            var shape: int = cell.get("shape", 0)
            if pos.x < 0 or pos.y < 0 or pos.x >= width or pos.y >= height or shape < 0 or shape > 4 or cells.has(pos):
                return fail(root, "Invalid or duplicate tile cell.")
            cells[pos] = cell
        var layer_decos: Array = []
        for pos in cells:
            var cell: Dictionary = cells[pos]
            if not visible(cell.get("groupId", ""), groups):
                if not error.is_empty(): return fail(root, error)
                continue
            var shape: int = cell.get("shape", 0)
            var material: String = cell.get("material", "terrain")
            var mask := 0
            for i in range(8):
                var offset: Vector2i = OFFSETS[i]
                var neighbor_pos: Vector2i = pos + offset
                var outside: bool = neighbor_pos.x < 0 or neighbor_pos.y < 0 or neighbor_pos.x >= width or neighbor_pos.y >= height
                var neighbor: Dictionary = cells.get(neighbor_pos, {})
                var connected: bool = outside or (not neighbor.is_empty() and neighbor.get("material", "terrain") == material and visible(neighbor.get("groupId", ""), groups))
                if connected and has_edge(shape, offset) and has_edge(0 if outside else neighbor.get("shape", 0), -offset): mask |= 1 << i
            if not error.is_empty(): return fail(root, error)
            var raw_mask := mask
            mask = normalize_mask(mask) if shape == 0 else 0
            if not materials.has(material): return fail(root, "Missing material: " + material)
            var matched: Array = []
            var fallback_sprite: Dictionary = {}
            for candidate in materials[material].get("sprites", []):
                if candidate.get("shape", 0) == shape:
                    if candidate.get("mask", 0) == mask:
                        matched.append(candidate)
                    elif candidate.get("mask", 0) == 0 and fallback_sprite.is_empty():
                        fallback_sprite = candidate
            var sprite: Dictionary = {}
            if matched.size() == 1:
                sprite = matched[0]
            elif matched.size() > 1:
                var weights: Array = []
                for c in matched: weights.append(c.get("weight", 1))
                sprite = matched[pick_weighted_index(cell_hash(str(room.get("id", "")), pos.x, pos.y, 0 if shape == 0 else shape), weights)]
            else:
                sprite = fallback_sprite
            if sprite.is_empty() or sprite.get("width",16) != 16 or sprite.get("height",16) != 16: return fail(root, "Missing 16 by 16 terrain sprite.")
            var points := PackedVector2Array()
            var unit_uv := polygon(shape)
            for point in unit_uv: points.append(Vector2(pos.x + point.x, -pos.y - point.y) * unit)
            var data := surface(sprite, resource_root, cache, points, unit_uv)
            if data.is_empty(): return fail(root, error)
            view.surfaces.append(data)
            if shape == 0 and materials[material].get("autoRules") is Array:
                var rules: Array = materials[material].get("autoRules", [])
                for r_idx in range(rules.size()):
                    var rule = rules[r_idx]
                    if not rule is Dictionary or not rule.get("enabled", true) or not rule.get("sprite") is Dictionary: continue
                    if not matches_pattern(raw_mask, str(rule.get("pattern", ""))): continue
                    var chance: float = float(rule.get("chance", 1.0))
                    if chance < 1.0 and float(cell_hash(str(room.get("id", "")), pos.x, pos.y, 1000 + r_idx) % 10000) / 10000.0 >= chance: continue
                    var ox: int = int(rule.get("offsetX", 0))
                    var oy: int = int(rule.get("offsetY", 0))
                    var deco_pts := PackedVector2Array()
                    var deco_uv := polygon(0)
                    for pt in deco_uv: deco_pts.append(Vector2(pos.x + ox + pt.x, -(pos.y + oy) - pt.y) * unit)
                    var deco_data := surface(rule.get("sprite"), resource_root, cache, deco_pts, deco_uv)
                    if deco_data.is_empty(): return fail(root, error)
                    deco_data["color"] = Color(1.0, 1.0, 1.0, clampf(float(rule.get("alpha", 1.0)), 0.0, 1.0))
                    layer_decos.append(deco_data)
            if layer == "foreground":
                var collision := CollisionPolygon2D.new()
                var holder: CollisionObject2D = body
                if material == "traversal-ladder":
                    holder = Area2D.new()
                    root.add_child(holder)
                    holder.owner = root
                    holder.add_to_group("studio_ladder", true)
                elif material == "traversal-floor":
                    holder = StaticBody2D.new()
                    root.add_child(holder)
                    holder.owner = root
                    holder.add_to_group("studio_drop_through_floor", true)
                    collision.one_way_collision = true
                    collision.one_way_collision_margin = unit * 0.05
                    var top := Vector2(pos.x, -pos.y - 1) * unit
                    points = PackedVector2Array([top, top + Vector2(unit, 0), top + Vector2(unit, unit * 0.25), top + Vector2(0, unit * 0.25)])
                collision.polygon = points
                holder.add_child(collision)
                collision.owner = root
        view.surfaces.append_array(layer_decos)
    var object_ids := {}
    for object in room.get("objects", []):
        if object_ids.has(object.get("id", "")): return fail(root, "Duplicate object ID.")
        object_ids[object.get("id", "")] = true
        if not visible(object.get("groupId", ""), groups):
            if not error.is_empty(): return fail(root, error)
            continue
        var layer: int = object.get("layer", 2)
        var w: float = object.get("width", 1)
        var h: float = object.get("height", 1)
        if not layer in [2,3,4,5] or w <= 0 or h <= 0: return fail(root, "Invalid object dimensions or layer.")
        var key := str(object.get("definition", "")).to_lower()
        var portal := key == "portal"
        var invisible_wall := key == "invisiblewall"
        var holder: Node2D
        if invisible_wall: holder = StaticBody2D.new()
        elif portal or layer == 3: holder = Area2D.new()
        else: holder = Node2D.new()
        holder.name = "Object"
        holder.set_meta("object", object)
        holder.position = Vector2(object.get("x",0) + w / 2, -object.get("y",0) - h / 2) * unit
        holder.rotation_degrees = -float(object.get("rotation",0))
        holder.scale = Vector2(object.get("scaleX",1),object.get("scaleY",1))
        root.add_child(holder)
        holder.owner = root
        var points := PackedVector2Array()
        var unit_uv := polygon(0)
        for point in unit_uv: points.append(Vector2((point.x - 0.5)*w, -(point.y-0.5)*h)*unit)
        if layer == 3 or portal or invisible_wall:
            var collision := CollisionPolygon2D.new()
            collision.polygon = points
            holder.add_child(collision)
            collision.owner = root
        else:
            var definition: Dictionary = definitions.get(str(object.get("definition", "object")).to_lower(), {})
            var data: Dictionary
            if definition.get("sprite") is Dictionary:
                data = surface(definition.sprite, resource_root, cache, points, unit_uv)
                if data.is_empty(): return fail(root, error)
            else: data = {"points":points, "uv":PackedVector2Array(), "color":Color.from_string(definition.get("color", "#FFFFFF"), Color.WHITE)}
            var view = RoomView.new()
            view.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
            view.z_index = -10 if layer == 5 else 20 if layer == 4 else 10
            view.surfaces.append(data)
            holder.add_child(view)
            view.owner = root
    var view_camera = preload("pixel-camera.gd").new()
    view_camera.pixels_per_unit = ppu
    view_camera.reference_resolution = reference
    view_camera.name = "RoomCamera"
    view_camera.position = Vector2(reference.x, -reference.y) / (2.0 * ppu)
    view_camera.zoom = Vector2(ppu, ppu)
    root.add_child(view_camera)
    view_camera.owner = root
    var triggers = preload("trigger-manager.gd").new()
    triggers.name = "TriggerManager"
    root.add_child(triggers)
    triggers.owner = root
    if not triggers.register_room(room): return fail(root, triggers.error)
    return root

func load_world(map_path: String, catalog_path: String, resource_root: String) -> Node2D:
    var document := read_json(map_path)
    if document.is_empty(): return null
    var catalog := read_json(catalog_path)
    if catalog.is_empty(): return null
    return build_world_from_data(document, catalog, resource_root)

func build_world_from_data(document: Dictionary, catalog: Dictionary, resource_root: String) -> Node2D:
    error = ""
    if document.is_empty() or catalog.is_empty():
        error = "Document and catalog data are required."
        return null
    var rooms = document.get("rooms", [])
    if not rooms is Array or rooms.is_empty() or rooms.size() > 1024:
        error = "Invalid room list."
        return null
    var world := Node2D.new()
    world.name = "MetroidvaniaStudioWorld"
    world.set_meta("document", document)
    var shared_triggers = preload("trigger-manager.gd").new()
    shared_triggers.name = "TriggerManager"
    world.add_child(shared_triggers)
    shared_triggers.owner = world
    var portal_room_by_id := {}
    var portal_targets := {}
    for room in rooms:
        if not room is Dictionary: continue
        var rid := str(room.get("id", ""))
        for obj in room.get("objects", []):
            if not obj is Dictionary: continue
            var oid := str(obj.get("id", ""))
            if not oid.is_empty():
                portal_room_by_id[oid] = rid
                for prop in obj.get("properties", []):
                    if prop is Dictionary and str(prop.get("key", "")) == "targetPortalId":
                        var target := str(prop.get("value", "")).strip_edges()
                        if not target.is_empty(): portal_targets[oid] = target
    var resolved_portals := {}
    for src_id in portal_targets:
        var dst_id: String = portal_targets[src_id]
        if portal_room_by_id.has(dst_id):
            resolved_portals[src_id] = {"roomId": portal_room_by_id[dst_id], "objectId": dst_id}
    world.set_meta("portal_links", resolved_portals)
    var shared_cache := {}
    var first_ref := Vector2i(320, 180)
    var first_ppu := 16
    for idx in range(rooms.size()):
        var room_dict: Dictionary = rooms[idx]
        var room_node: Node2D = _build_room_parsed(document, catalog, resource_root, str(room_dict.get("id", "")), shared_cache)
        if room_node == null: return fail(world, error)
        if idx == 0:
            first_ref = room_node.get_meta("reference_resolution", Vector2i(320, 180))
            first_ppu = int(room_node.get_meta("ppu", 16))
        room_node.name = "Room_" + str(room_dict.get("id", idx))
        var local_triggers = room_node.get_node_or_null("TriggerManager")
        if local_triggers != null:
            room_node.remove_child(local_triggers)
            local_triggers.free()
        var local_cam = room_node.get_node_or_null("RoomCamera")
        if idx > 0 and local_cam != null:
            room_node.remove_child(local_cam)
            local_cam.free()
        world.add_child(room_node)
        set_owner_recursive(room_node, world)
        if not shared_triggers.register_room(room_dict): return fail(world, shared_triggers.error)
    world.set_meta("ppu", first_ppu)
    world.set_meta("reference_resolution", first_ref)
    return world

static func set_owner_recursive(node: Node, new_owner: Node) -> void:
    node.owner = new_owner
    for child in node.get_children():
        set_owner_recursive(child, new_owner)
