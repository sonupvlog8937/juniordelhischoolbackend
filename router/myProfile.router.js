const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/myProfile.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER", "LIBRARIAN", "STUDENT", "PARENT"];

router.get("/", authMiddleware(roles), controller.getMyProfile);
router.put("/", authMiddleware(roles), controller.updateMyProfile);
router.post("/leave", authMiddleware(roles), controller.applyMyLeave);
router.delete("/leave/:id", authMiddleware(roles), controller.cancelMyLeave);

module.exports = router;
