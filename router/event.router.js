const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/event.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "TEACHER", "STUDENT", "PARENT", "RECEPTIONIST", "ACCOUNTANT", "LIBRARIAN"];

router.get("/", authMiddleware(roles), controller.getEvents);
router.get("/upcoming", authMiddleware(roles), controller.getUpcomingEvents);
router.get("/:id", authMiddleware(roles), controller.getEvent);
router.post("/", authMiddleware(roles), controller.createEvent);
router.put("/:id", authMiddleware(roles), controller.updateEvent);
router.delete("/:id", authMiddleware(roles), controller.deleteEvent);
router.post("/:id/rsvp", authMiddleware(roles), controller.rsvpEvent);
router.get("/:id/attendees", authMiddleware(roles), controller.getAttendees);

module.exports = router;
