const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/storeRoom.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER", "PARENT", "STUDENT"];

router.get("/rooms/users", authMiddleware(roles), controller.getRoomUsers);
router.patch("/rooms/:id/status", authMiddleware(roles), controller.updateRoomStatus);
router.get("/items/options", authMiddleware(roles), controller.getItemOptions);
router.patch("/items/:id/status", authMiddleware(roles), controller.updateItemStatus);
router.post("/transactions/record", authMiddleware(roles), controller.recordTransaction);

router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.put("/:resource/:id", authMiddleware(roles), controller.update);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);

module.exports = router;
