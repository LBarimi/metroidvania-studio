using System;
using System.Collections.Generic;
using UnityEngine;

namespace MetroidvaniaStudio.Integration
{
    public sealed class StudioImportedWorld : MonoBehaviour
    {
        public string sourceMapGuid;
        [TextArea] public string documentJson;
        public StudioResourceLibrary resources;
        public List<StudioImportedRoom> rooms = new List<StudioImportedRoom>();
        [NonSerialized] private StudioTriggerManager triggers;
        [NonSerialized] private Dictionary<string, StudioImportedRoom> roomsById;
        [NonSerialized] private Dictionary<string, (StudioImportedRoom room, StudioPlacedObject placed)> objectsById;

        public StudioTriggerManager Triggers
        {
            get
            {
                if (triggers == null)
                {
                    triggers = new StudioTriggerManager();
                    if (!string.IsNullOrWhiteSpace(documentJson))
                    {
                        var doc = StudioRoomBuilder.Parse(documentJson);
                        if (doc?.rooms != null)
                            foreach (var room in doc.rooms) triggers.RegisterRoom(room);
                    }
                }
                return triggers;
            }
        }

        public void Initialize(string json, StudioResourceLibrary library, StudioTriggerManager manager, List<StudioImportedRoom> builtRooms)
        {
            documentJson = json;
            resources = library;
            triggers = manager ?? new StudioTriggerManager();
            rooms = builtRooms ?? new List<StudioImportedRoom>();
            RebuildIndex();
        }

        private void RebuildIndex()
        {
            roomsById = new Dictionary<string, StudioImportedRoom>(StringComparer.Ordinal);
            objectsById = new Dictionary<string, (StudioImportedRoom, StudioPlacedObject)>(StringComparer.Ordinal);
            foreach (var room in rooms)
            {
                if (!room) continue;
                roomsById[room.roomId] = room;
                foreach (var placed in room.GetComponentsInChildren<StudioPlacedObject>(true))
                    if (placed?.data != null && !string.IsNullOrEmpty(placed.data.id))
                        objectsById[placed.data.id] = (room, placed);
            }
        }

        public bool TryFindRoom(string roomId, out StudioImportedRoom room)
        {
            if (roomsById == null) RebuildIndex();
            return roomsById.TryGetValue(roomId ?? "", out room);
        }

        public bool TryFindObject(string objectId, out StudioImportedRoom room, out StudioPlacedObject placed)
        {
            if (objectsById == null) RebuildIndex();
            if (objectsById.TryGetValue(objectId ?? "", out var found))
            {
                room = found.room;
                placed = found.placed;
                return true;
            }
            room = null;
            placed = null;
            return false;
        }

        public bool TryGetPortalTarget(string portalObjectId, out StudioImportedRoom targetRoom, out StudioPlacedObject targetPortal)
        {
            targetRoom = null;
            targetPortal = null;
            if (!TryFindObject(portalObjectId, out _, out var source) || source?.data?.properties == null) return false;
            var prop = source.data.properties.Find(p => p.key == "targetPortalId");
            if (prop == null || string.IsNullOrWhiteSpace(prop.value)) return false;
            return TryFindObject(prop.value.Trim(), out targetRoom, out targetPortal);
        }
    }
}
