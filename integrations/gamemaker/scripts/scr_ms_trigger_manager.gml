// Metroidvania Studio — GameMaker (GML) Trigger Manager
// Matches Unity, Godot, Unreal Engine, and SDL trigger contracts (Trigger001–Trigger200).

function MsTriggerManager() constructor {
    on_triggered = undefined;
    _entries = {};
    _owners = {};
    _consumed = {};

    static _find_prop = function(_props, _key) {
        if (!is_array(_props)) return undefined;
        var _n = array_length(_props);
        for (var _i = 0; _i < _n; _i++) {
            var _p = _props[_i];
            if (is_struct(_p) && variable_struct_exists(_p, "key") && _p.key == _key) {
                return variable_struct_exists(_p, "value") ? string(_p.value) : "";
            }
        }
        return undefined;
    };

    static unregister_room = function(_room_id) {
        var _rid = string(_room_id);
        var _keys = variable_struct_get_names(_owners);
        for (var _i = 0; _i < array_length(_keys); _i++) {
            var _oid = _keys[_i];
            if (variable_struct_get(_owners, _oid) == _rid) {
                variable_struct_remove(_owners, _oid);
                if (variable_struct_exists(_entries, _oid)) variable_struct_remove(_entries, _oid);
            }
        }
    };

    static register_room = function(_room) {
        if (!is_struct(_room) || !variable_struct_exists(_room, "id")) return false;
        var _room_id = string(_room.id);
        unregister_room(_room_id);
        var _room_name = variable_struct_exists(_room, "name") ? string(_room.name) : _room_id;
        var _room_x = variable_struct_exists(_room, "x") ? real(_room.x) : 0;
        var _room_y = variable_struct_exists(_room, "y") ? real(_room.y) : 0;
        var _objects = variable_struct_exists(_room, "objects") && is_array(_room.objects) ? _room.objects : [];
        var _n = array_length(_objects);
        for (var _i = 0; _i < _n; _i++) {
            var _obj = _objects[_i];
            if (!is_struct(_obj) || !variable_struct_exists(_obj, "id")) continue;
            var _layer = variable_struct_exists(_obj, "layer") ? real(_obj.layer) : 2;
            var _def = variable_struct_exists(_obj, "definition") ? string(_obj.definition) : "";
            var _def_low = string_lower(_def);
            if (_layer != 3 || _def_low == "portal" || _def_low == "invisiblewall") continue;
            var _props = variable_struct_exists(_obj, "properties") ? _obj.properties : [];
            var _event_raw = _find_prop(_props, "event");
            var _event_id = is_undefined(_event_raw) ? 0 : ms_trigger_event_parse(_event_raw);
            var _once_raw = _find_prop(_props, "once");
            var _once = !is_undefined(_once_raw) && string_lower(string_trim(_once_raw)) == "true";
            var _desc = _find_prop(_props, "desc");
            if (is_undefined(_desc)) _desc = "";
            var _oid = string(_obj.id);
            if (variable_struct_exists(_owners, _oid) && variable_struct_get(_owners, _oid) != _room_id) {
                show_error("Metroidvania Studio: Duplicate trigger object ID across rooms: " + _oid, true);
            }
            variable_struct_set(_owners, _oid, _room_id);
            variable_struct_set(_entries, _oid, {
                room_id: _room_id,
                room_name: _room_name,
                room_x: _room_x,
                room_y: _room_y,
                object_id: _oid,
                definition: _def,
                event: _event_id,
                once: _once,
                description: _desc
            });
        }
        return true;
    };

    static get_trigger = function(_object_id) {
        var _key = string(_object_id);
        return variable_struct_exists(_entries, _key) ? variable_struct_get(_entries, _key) : undefined;
    };

    static try_request = function(_object_id) {
        var _key = string(_object_id);
        if (!variable_struct_exists(_entries, _key)) return undefined;
        var _info = variable_struct_get(_entries, _key);
        if (_info.event <= 0) return undefined;
        if (_info.once && variable_struct_exists(_consumed, _key)) return undefined;
        if (_info.once) variable_struct_set(_consumed, _key, true);
        if (is_callable(on_triggered)) on_triggered(_info);
        return _info;
    };

    static reset_once = function(_object_id) {
        var _key = string(_object_id);
        if (variable_struct_exists(_consumed, _key)) variable_struct_remove(_consumed, _key);
    };

    static reset_all_once = function() {
        _consumed = {};
    };

    static clear = function() {
        _entries = {};
        _owners = {};
        _consumed = {};
    };
}
