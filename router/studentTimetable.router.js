const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/studentTimetable.controller");

const router = express.Router();
const schoolOnly = authMiddleware(["SCHOOL"]);

router.get("/options", schoolOnly, controller.options);
router.get("/teachers/:teacherId", schoolOnly, controller.getTeacherSchedule);
router.get("/:classId", schoolOnly, controller.getSchedule);
router.post("/slots", schoolOnly, controller.createSlot);
router.put("/slots/:id", schoolOnly, controller.updateSlot);
router.delete("/slots/:id", schoolOnly, controller.deleteSlot);

module.exports = router;
