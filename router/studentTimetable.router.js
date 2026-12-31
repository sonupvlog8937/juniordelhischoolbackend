const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/studentTimetable.controller");

const router = express.Router();
const schoolOnly = authMiddleware(["SCHOOL"]);
const readRoles = authMiddleware(["SCHOOL", "VICEADMIN", "VICE_ADMIN", "TEACHER", "STUDENT", "PARENT"]);

router.get("/options", readRoles, controller.options);
router.get("/my", readRoles, controller.getMyTimetable);
router.get("/teachers/:teacherId", readRoles, controller.getTeacherSchedule);
router.get("/:classId", readRoles, controller.getSchedule);
router.post("/slots", schoolOnly, controller.createSlot);
router.put("/slots/:id", schoolOnly, controller.updateSlot);
router.delete("/slots/:id", schoolOnly, controller.deleteSlot);

module.exports = router;
