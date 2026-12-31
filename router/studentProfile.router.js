const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/studentProfile.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "TEACHER", "STUDENT", "PARENT"];

// Static routes must be declared before /:resource
router.get("/students", authMiddleware(roles), controller.students);
router.get("/dashboard", authMiddleware(roles), controller.dashboard);
router.get("/stats", authMiddleware(roles), controller.stats);
router.get("/student/:studentId/annual", authMiddleware(roles), controller.annual);
router.get("/student/:studentId/cv", authMiddleware(roles), controller.cv);
router.get("/my-annual", authMiddleware(roles), controller.myAnnualProfile);
router.get("/my-cv", authMiddleware(roles), controller.myCV);
router.get("/my-sports-report", authMiddleware(roles), controller.mySportsReport);
router.get("/my-entries", authMiddleware(roles), controller.myEntries);
router.post("/my-entries", authMiddleware(roles), controller.createMyEntry);
router.put("/my-entries/:id", authMiddleware(roles), controller.updateMyEntry);
router.delete("/my-entries/:id", authMiddleware(roles), controller.deleteMyEntry);
router.post("/:resource/:id/review", authMiddleware(roles), controller.review);

router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.put("/:resource/:id", authMiddleware(roles), controller.update);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);
module.exports = router;
