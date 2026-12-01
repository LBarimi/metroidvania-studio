// Metroidvania Studio — GameMaker (GML) Map Format v2 Loader & World Builder
// Coordinates in JSON are 16px tile units, +X right, +Y up.
// GameMaker screen/room coordinates flip Y (+Y down) relative to room bottom-left origin.

function ms_load_json(_filepath) {
    if (!file_exists(_filepath)) {
        show_error("Metroidvania Studio: Missing JSON file: " + string(_filepath), true);
    }
    var _buf = buffer_load(_filepath);
    var _size = buffer_get_size(_buf);
    if (_size > 32 * 1024 * 1024) {
        buffer_delete(_buf);
        show_error("Metroidvania Studio: JSON exceeds 32 MiB limit.", true);
    }
    var _text = buffer_read(_buf, buffer_text);
    buffer_delete(_buf);
    if (string_length(_text) > 0 && ord(string_char_at(_text, 1)) == 65279) {
        _text = string_delete(_text, 1, 1);
    }
    return json_parse(_text);
}

function ms_normalize_mask(_mask) {
    _mask = _mask & 255;
    if ((_mask & 5) != 5) _mask &= ~2;
    if ((_mask & 20) != 20) _mask &= ~8;
    if ((_mask & 80) != 80) _mask &= ~32;
    if ((_mask & 65) != 65) _mask &= ~128;
    return _mask;
}

function ms_has_edge(_shape, _dx, _dy) {
    switch (_shape) {
        case 0: return true;
        case 1: return _dx < 0 || _dy < 0;
        case 2: return _dx > 0 || _dy < 0;
        case 3: return _dx < 0 || _dy > 0;
        case 4: return _dx > 0 || _dy > 0;
    }
    return false;
}

function ms_cell_hash(_room_id, _x, _y, _salt) {
    var _h = int64(2166136261);
    var _len = string_length(_room_id);
    for (var _i = 1; _i <= _len; _i++) {
        _h = ((_h ^ (ord(string_char_at(_room_id, _i)) & 255)) * int64(16777619)) & int64(4294967295);
    }
    _h = ((_h ^ ((int64(_x) * int64(73856093)) & int64(4294967295))) * int64(16777619)) & int64(4294967295);
    _h = ((_h ^ ((int64(_y) * int64(19349663)) & int64(4294967295))) * int64(16777619)) & int64(4294967295);
    _h = ((_h ^ ((int64(_salt) * int64(83492791)) & int64(4294967295))) * int64(16777619)) & int64(4294967295);
    return _h;
}

function ms_pick_weighted_index(_hash, _weights) {
    var _n = array_length(_weights);
    if (_n <= 1) return 0;
    var _total = int64(0);
    for (var _i = 0; _i < _n; _i++) _total += max(1, int64(_weights[_i]));
    if (_total <= 0) return 0;
    var _roll = _hash mod _total;
    var _cursor = int64(0);
    for (var _i = 0; _i < _n; _i++) {
        _cursor += max(1, int64(_weights[_i]));
        if (_roll < _cursor) return _i;
    }
    return _n - 1;
}

function ms_matches_pattern(_raw_mask, _pattern) {
    if (string_length(_pattern) != 9) return false;
    var _bits = [128, 1, 2, 64, -1, 4, 32, 16, 8];
    for (var _i = 0; _i < 9; _i++) {
        var _ch = string_char_at(_pattern, _i + 1);
        if (_ch == "?" || _ch == ".") continue;
        var _filled = (_bits[_i] < 0) ? true : ((_raw_mask & _bits[_i]) != 0);
        if (_ch == "1" && !_filled) return false;
        if (_ch == "0" && _filled) return false;
    }
    return true;
}

function _ms_group_visible(_group_id, _groups) {
    var _cur = string(_group_id);
    var _guard = 0;
    while (_cur != "" && _guard < 128) {
        if (!variable_struct_exists(_groups, _cur)) return true;
        var _g = variable_struct_get(_groups, _cur);
        if (variable_struct_exists(_g, "visible") && !_g.visible) return false;
        _cur = variable_struct_exists(_g, "parentId") ? string(_g.parentId) : "";
        _guard++;
    }
    return true;
}

function _ms_resolve_texture(_asset, _resource_root, _cache) {
    if (variable_struct_exists(_cache, _asset)) return variable_struct_get(_cache, _asset);
    if (string_length(_asset) == 0 || string_char_at(_asset, 1) == "/" || string_pos("..", _asset) > 0 || string_pos(":", _asset) > 0 || string_pos("\\", _asset) > 0) {
        show_error("Metroidvania Studio: Resource paths must remain relative inside resource_root: " + _asset, true);
    }
    var _path = (_resource_root == "") ? _asset : (_resource_root + "/" + _asset);
    if (!file_exists(_path)) {
        show_error("Metroidvania Studio: Missing texture file: " + _path, true);
    }
    var _spr = sprite_add(_path, 1, false, false, 0, 0);
    if (!sprite_exists(_spr)) {
        show_error("Metroidvania Studio: Failed to decode texture file: " + _path, true);
    }
    variable_struct_set(_cache, _asset, _spr);
    return _spr;
}

function ms_load_room(_map_path, _catalog_path, _resource_root, _room_id = "") {
    var _doc = ms_load_json(_map_path);
    var _cat = ms_load_json(_catalog_path);
    return _ms_build_room_from_parsed(_doc, _cat, _resource_root, _room_id, {}, new MsTriggerManager(), true);
}

function ms_load_world(_map_path, _catalog_path, _resource_root) {
    var _doc = ms_load_json(_map_path);
    var _cat = ms_load_json(_catalog_path);
    if (!variable_struct_exists(_doc, "rooms") || !is_array(_doc.rooms)) {
        show_error("Metroidvania Studio: Map is missing rooms array.", true);
    }
    var _shared_cache = {};
    var _shared_triggers = new MsTriggerManager();
    var _rooms_arr = [];
    var _rooms_by_id = {};
    var _object_room = {};
    var _pending_links = [];
    var _n = array_length(_doc.rooms);
    for (var _i = 0; _i < _n; _i++) {
        var _r = _doc.rooms[_i];
        var _built = _ms_build_room_from_parsed(_doc, _cat, _resource_root, _r.id, _shared_cache, _shared_triggers, false);
        array_push(_rooms_arr, _built);
        variable_struct_set(_rooms_by_id, string(_r.id), _built);
        if (variable_struct_exists(_r, "objects") && is_array(_r.objects)) {
            var _on = array_length(_r.objects);
            for (var _j = 0; _j < _on; _j++) {
                var _o = _r.objects[_j];
                if (!is_struct(_o) || !variable_struct_exists(_o, "id")) continue;
                variable_struct_set(_object_room, string(_o.id), string(_r.id));
                if (variable_struct_exists(_o, "properties") && is_array(_o.properties)) {
                    for (var _k = 0; _k < array_length(_o.properties); _k++) {
                        var _pr = _o.properties[_k];
                        if (is_struct(_pr) && variable_struct_exists(_pr, "key") && _pr.key == "targetPortalId" && variable_struct_exists(_pr, "value")) {
                            var _val = string_trim(string(_pr.value));
                            if (_val != "") array_push(_pending_links, { src: string(_o.id), dst: _val });
                        }
                    }
                }
            }
        }
    }
    var _portal_links = {};
    for (var _l = 0; _l < array_length(_pending_links); _l++) {
        var _link = _pending_links[_l];
        if (variable_struct_exists(_object_room, _link.src) && variable_struct_exists(_object_room, _link.dst)) {
            variable_struct_set(_portal_links, _link.src, {
                source_room_id: variable_struct_get(_object_room, _link.src),
                source_portal_id: _link.src,
                target_room_id: variable_struct_get(_object_room, _link.dst),
                target_portal_id: _link.dst
            });
        }
    }
    return {
        name: variable_struct_exists(_doc, "name") ? string(_doc.name) : "World",
        rooms: _rooms_arr,
        rooms_by_id: _rooms_by_id,
        portal_links: _portal_links,
        triggers: _shared_triggers,
        textures: _shared_cache
    };
}

function ms_find_room(_world, _room_id) {
    var _k = string(_room_id);
    return variable_struct_exists(_world.rooms_by_id, _k) ? variable_struct_get(_world.rooms_by_id, _k) : undefined;
}

function ms_find_portal_target(_world, _portal_id) {
    var _k = string(_portal_id);
    return variable_struct_exists(_world.portal_links, _k) ? variable_struct_get(_world.portal_links, _k) : undefined;
}

function _ms_build_room_from_parsed(_doc, _cat, _resource_root, _room_id, _tex_cache, _triggers, _owns_textures) {
    if (!variable_struct_exists(_doc, "formatVersion") || (_doc.formatVersion != 1 && _doc.formatVersion != 2)) show_error("Unsupported map format version.", true);
    if (!variable_struct_exists(_doc, "tileSize") || _doc.tileSize != 16) show_error("Tile size must be 16.", true);
    if (!variable_struct_exists(_doc, "rooms") || !is_array(_doc.rooms)) show_error("Missing rooms array.", true);
    var _wanted = is_undefined(_room_id) ? "" : string(_room_id);
    var _room = undefined;
    for (var _i = 0; _i < array_length(_doc.rooms); _i++) {
        if (_doc.rooms[_i].id == _wanted || (_wanted == "" && is_undefined(_room))) {
            _room = _doc.rooms[_i];
            if (_wanted != "") break;
        }
    }
    if (is_undefined(_room)) show_error("Room ID not found: " + _wanted, true);

    var _has_cam = variable_struct_exists(_cat, "camera") && is_struct(_cat.camera);
    var _ppu = _has_cam && variable_struct_exists(_cat.camera, "ppu") ? real(_cat.camera.ppu) : 16;
    var _ref_w = _has_cam && variable_struct_exists(_cat.camera, "referenceWidth") ? real(_cat.camera.referenceWidth) : 320;
    var _ref_h = _has_cam && variable_struct_exists(_cat.camera, "referenceHeight") ? real(_cat.camera.referenceHeight) : 180;
    if (variable_struct_exists(_doc, "properties") && is_array(_doc.properties)) {
        for (var _p = 0; _p < array_length(_doc.properties); _p++) {
            var _pk = _doc.properties[_p].key;
            if (_pk == "metroidvaniaStudio.camera.ppu") _ppu = real(_doc.properties[_p].value);
            else if (_pk == "metroidvaniaStudio.camera.width") _ref_w = real(_doc.properties[_p].value);
            else if (_pk == "metroidvaniaStudio.camera.height") _ref_h = real(_doc.properties[_p].value);
        }
    }

    var _groups = {};
    if (variable_struct_exists(_doc, "layerGroups") && is_array(_doc.layerGroups)) {
        for (var _g = 0; _g < array_length(_doc.layerGroups); _g++) {
            variable_struct_set(_groups, string(_doc.layerGroups[_g].id), _doc.layerGroups[_g]);
        }
    }
    var _materials = {};
    if (variable_struct_exists(_cat, "materials") && is_array(_cat.materials)) {
        for (var _m = 0; _m < array_length(_cat.materials); _m++) {
            variable_struct_set(_materials, string(_cat.materials[_m].id), _cat.materials[_m]);
        }
    }

    var _draw_bg = [];
    var _draw_fg = [];
    var _ladders = {};
    var _floors = {};
    var _solids = [];
    var _offsets = [[0,1],[1,1],[1,0],[1,-1],[0,-1],[-1,-1],[-1,0],[-1,1]];
    var _layer_names = ["background", "foreground"];

    for (var _li = 0; _li < 2; _li++) {
        var _lname = _layer_names[_li];
        var _src = (variable_struct_exists(_room, _lname) && is_array(variable_struct_get(_room, _lname))) ? variable_struct_get(_room, _lname) : [];
        var _cell_map = {};
        for (var _c = 0; _c < array_length(_src); _c++) {
            var _cell = _src[_c];
            variable_struct_set(_cell_map, string(_cell.x) + "," + string(_cell.y), _cell);
        }
        var _target_list = (_li == 0) ? _draw_bg : _draw_fg;
        var _layer_decos = [];
        for (var _c = 0; _c < array_length(_src); _c++) {
            var _cell = _src[_c];
            var _gid = variable_struct_exists(_cell, "groupId") ? string(_cell.groupId) : "";
            if (!_ms_group_visible(_gid, _groups)) continue;
            var _cx = real(_cell.x), _cy = real(_cell.y), _shape = variable_struct_exists(_cell, "shape") ? real(_cell.shape) : 0;
            var _mat_id = variable_struct_exists(_cell, "material") ? string(_cell.material) : "terrain";
            var _mask = 0;
            for (var _s = 0; _s < 8; _s++) {
                var _nx = _cx + _offsets[_s][0], _ny = _cy + _offsets[_s][1];
                var _out = (_nx < 0 || _ny < 0 || _nx >= _room.width || _ny >= _room.height);
                var _nkey = string(_nx) + "," + string(_ny);
                var _connected = _out;
                var _nshape = 0;
                if (!_out && variable_struct_exists(_cell_map, _nkey)) {
                    var _nb = variable_struct_get(_cell_map, _nkey);
                    var _nb_gid = variable_struct_exists(_nb, "groupId") ? string(_nb.groupId) : "";
                    var _nb_mat = variable_struct_exists(_nb, "material") ? string(_nb.material) : "terrain";
                    if (_nb_mat == _mat_id && _ms_group_visible(_nb_gid, _groups)) {
                        _connected = true;
                        _nshape = variable_struct_exists(_nb, "shape") ? real(_nb.shape) : 0;
                    }
                }
                if (_connected && ms_has_edge(_shape, _offsets[_s][0], _offsets[_s][1]) && ms_has_edge(_nshape, -_offsets[_s][0], -_offsets[_s][1])) {
                    _mask |= (1 << _s);
                }
            }
            var _raw_mask = _mask;
            var _norm_mask = (_shape == 0) ? ms_normalize_mask(_mask) : 0;
            if (!variable_struct_exists(_materials, _mat_id)) continue;
            var _mat = variable_struct_get(_materials, _mat_id);
            var _mat_sprites = (variable_struct_exists(_mat, "sprites") && is_array(_mat.sprites)) ? _mat.sprites : [];
            var _matched = [];
            var _fallback = undefined;
            for (var _si = 0; _si < array_length(_mat_sprites); _si++) {
                var _cand = _mat_sprites[_si];
                var _cshape = variable_struct_exists(_cand, "shape") ? real(_cand.shape) : 0;
                var _cmask = variable_struct_exists(_cand, "mask") ? real(_cand.mask) : 0;
                if (_cshape == _shape) {
                    if (_cmask == _norm_mask) array_push(_matched, _cand);
                    else if (_cmask == 0 && is_undefined(_fallback)) _fallback = _cand;
                }
            }
            var _chosen = undefined;
            if (array_length(_matched) == 1) _chosen = _matched[0];
            else if (array_length(_matched) > 1) {
                var _weights = [];
                for (var _wi = 0; _wi < array_length(_matched); _wi++) {
                    array_push(_weights, variable_struct_exists(_matched[_wi], "weight") ? real(_matched[_wi].weight) : 1);
                }
                _chosen = _matched[ms_pick_weighted_index(ms_cell_hash(string(_room.id), _cx, _cy, _shape == 0 ? 0 : _shape), _weights)];
            } else _chosen = _fallback;
            if (!is_undefined(_chosen)) {
                var _spr_id = _ms_resolve_texture(string(_chosen.asset), _resource_root, _tex_cache);
                var _tex_w = sprite_get_width(_spr_id), _tex_h = sprite_get_height(_spr_id);
                var _sx = real(_chosen.x), _sy_b = real(_chosen.y), _sw = real(_chosen.width), _sh = real(_chosen.height);
                if (_sx < 0 || _sy_b < 0 || _sw <= 0 || _sh <= 0 || _sx + _sw > _tex_w || _sy_b + _sh > _tex_h) {
                    show_error("Metroidvania Studio: Sprite rectangle is outside texture bounds.", true);
                }
                array_push(_target_list, {
                    sprite: _spr_id,
                    sx: _sx,
                    sy: _tex_h - _sy_b - _sh,
                    sw: _sw,
                    sh: _sh,
                    px: _cx * 16,
                    py: (_room.height - 1 - _cy) * 16,
                    alpha: 1
                });
            }
            if (_shape == 0 && variable_struct_exists(_mat, "autoRules") && is_array(_mat.autoRules)) {
                for (var _ri = 0; _ri < array_length(_mat.autoRules); _ri++) {
                    var _rule = _mat.autoRules[_ri];
                    if (variable_struct_exists(_rule, "enabled") && !_rule.enabled) continue;
                    if (!variable_struct_exists(_rule, "sprite") || !is_struct(_rule.sprite)) continue;
                    if (!ms_matches_pattern(_raw_mask, string(_rule.pattern))) continue;
                    var _chance = variable_struct_exists(_rule, "chance") ? real(_rule.chance) : 1;
                    if (_chance < 1 && ((ms_cell_hash(string(_room.id), _cx, _cy, 1000 + _ri) mod 10000) / 10000) >= _chance) continue;
                    var _rspr = _ms_resolve_texture(string(_rule.sprite.asset), _resource_root, _tex_cache);
                    var _rtw = sprite_get_width(_rspr), _rth = sprite_get_height(_rspr);
                    var _rsx = real(_rule.sprite.x), _rsy_b = real(_rule.sprite.y), _rsw = real(_rule.sprite.width), _rsh = real(_rule.sprite.height);
                    if (_rsx < 0 || _rsy_b < 0 || _rsw <= 0 || _rsh <= 0 || _rsx + _rsw > _rtw || _rsy_b + _rsh > _rth) {
                        show_error("Metroidvania Studio: Auto-rule sprite rectangle is outside texture bounds.", true);
                    }
                    var _ox = variable_struct_exists(_rule, "offsetX") ? real(_rule.offsetX) : 0;
                    var _oy = variable_struct_exists(_rule, "offsetY") ? real(_rule.offsetY) : 0;
                    array_push(_layer_decos, {
                        sprite: _rspr,
                        sx: _rsx,
                        sy: _rth - _rsy_b - _rsh,
                        sw: _rsw,
                        sh: _rsh,
                        px: (_cx + _ox) * 16,
                        py: (_room.height - 1 - (_cy + _oy)) * 16,
                        alpha: variable_struct_exists(_rule, "alpha") ? clamp(real(_rule.alpha), 0, 1) : 1
                    });
                }
            }
            if (_li == 1) {
                var _ckey = string(_cx) + "," + string(_cy);
                if (_mat_id == "traversal-ladder") variable_struct_set(_ladders, _ckey, true);
                else if (_mat_id == "traversal-floor") variable_struct_set(_floors, _ckey, true);
                else array_push(_solids, { x: _cx, y: _cy, shape: _shape });
            }
        }
        for (var _di = 0; _di < array_length(_layer_decos); _di++) array_push(_target_list, _layer_decos[_di]);
    }

    _triggers.register_room(_room);
    return {
        id: string(_room.id),
        name: variable_struct_exists(_room, "name") ? string(_room.name) : string(_room.id),
        x: variable_struct_exists(_room, "x") ? real(_room.x) : 0,
        y: variable_struct_exists(_room, "y") ? real(_room.y) : 0,
        width: real(_room.width),
        height: real(_room.height),
        ppu: _ppu,
        reference_width: _ref_w,
        reference_height: _ref_h,
        background_tiles: _draw_bg,
        foreground_tiles: _draw_fg,
        solids: _solids,
        ladders: _ladders,
        floors: _floors,
        objects: variable_struct_exists(_room, "objects") && is_array(_room.objects) ? _room.objects : [],
        triggers: _triggers,
        textures: _tex_cache,
        _owns_textures: _owns_textures
    };
}

function ms_draw_room(_room, _origin_x, _origin_y) {
    var _bg = _room.background_tiles;
    for (var _i = 0; _i < array_length(_bg); _i++) {
        var _t = _bg[_i];
        draw_sprite_part_ext(_t.sprite, 0, _t.sx, _t.sy, _t.sw, _t.sh, _origin_x + _t.px, _origin_y + _t.py, 1, 1, c_white, _t.alpha);
    }
    var _fg = _room.foreground_tiles;
    for (var _i = 0; _i < array_length(_fg); _i++) {
        var _t = _fg[_i];
        draw_sprite_part_ext(_t.sprite, 0, _t.sx, _t.sy, _t.sw, _t.sh, _origin_x + _t.px, _origin_y + _t.py, 1, 1, c_white, _t.alpha);
    }
}

function ms_is_climbable(_room, _tx, _ty) {
    var _key = string(floor(_tx)) + "," + string(floor(_ty));
    return variable_struct_exists(_room.ladders, _key);
}

function ms_find_floor_landing(_room, _prev_x, _prev_y, _next_x, _next_y, _drop_through) {
    if (_drop_through || _next_y >= _prev_y) return undefined;
    var _top_row = floor(_prev_y);
    var _bot_row = floor(_next_y) - 1;
    var _dy = _prev_y - _next_y;
    for (var _row = _top_row; _row >= _bot_row; _row--) {
        var _surface = _row + 1;
        if (_prev_y >= _surface - 0.001 && _next_y <= _surface + 0.001) {
            var _t = clamp((_prev_y - _surface) / _dy, 0, 1);
            var _cross_x = _prev_x + (_next_x - _prev_x) * _t;
            var _col = floor(_cross_x);
            if (variable_struct_exists(_room.floors, string(_col) + "," + string(_row))) {
                return _surface;
            }
        }
    }
    return undefined;
}

function ms_destroy_room(_room) {
    if (!_room._owns_textures) return;
    var _keys = variable_struct_get_names(_room.textures);
    for (var _i = 0; _i < array_length(_keys); _i++) {
        var _spr = variable_struct_get(_room.textures, _keys[_i]);
        if (sprite_exists(_spr)) sprite_delete(_spr);
    }
    _room.textures = {};
}

function ms_destroy_world(_world) {
    var _keys = variable_struct_get_names(_world.textures);
    for (var _i = 0; _i < array_length(_keys); _i++) {
        var _spr = variable_struct_get(_world.textures, _keys[_i]);
        if (sprite_exists(_spr)) sprite_delete(_spr);
    }
    _world.textures = {};
}
