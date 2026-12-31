const express = require("express");
const router = express.Router();
const authMiddleware = require("../auth/auth");
const homeworkController = require("../controller/homework.controller");

// Homework routes
router.get("/communicate/options", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.getCommunicateHomeworkOptions);
router.get("/communicate/list", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.getCommunicateHomeworks);
router.post("/communicate", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.createCommunicateHomework);
router.get("/communicate/:id", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.getCommunicateHomeworkById);
router.put("/communicate/:id", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.updateCommunicateHomework);
router.delete("/communicate/:id", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.deleteCommunicateHomework);
router.post("/create", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.createHomework);
router.get("/my", authMiddleware(["SCHOOL", "VICE_ADMIN", "VICEADMIN", "TEACHER", "STUDENT", "PARENT"]), homeworkController.getMyHomework);
router.post("/my/submit", authMiddleware(["SCHOOL", "STUDENT", "PARENT"]), homeworkController.submitMyHomework);
router.get("/all", authMiddleware(["SCHOOL", "TEACHER", "STUDENT", "PARENT"]), homeworkController.getAllHomework);
router.get("/:id", authMiddleware(["SCHOOL", "TEACHER", "STUDENT", "PARENT"]), homeworkController.getHomeworkById);
router.put("/:id", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.updateHomework);
router.delete("/:id", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.deleteHomework);

// Submission routes
router.post("/submit", authMiddleware(["SCHOOL", "STUDENT"]), homeworkController.submitHomework);
router.get("/:homeworkId/submissions", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.getHomeworkSubmissions);
router.put("/submission/:submissionId/evaluate", authMiddleware(["SCHOOL", "TEACHER"]), homeworkController.evaluateHomework);

module.exports = router;
