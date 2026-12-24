const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/campusFeed.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "TEACHER", "STUDENT", "PARENT", "RECEPTIONIST", "ACCOUNTANT", "LIBRARIAN"];

router.get("/", authMiddleware(roles), controller.getFeed);
router.post("/upload", authMiddleware(roles), controller.uploadMedia);
router.post("/posts", authMiddleware(roles), controller.createPost);
router.post("/posts/:id/like", authMiddleware(roles), controller.toggleLike);
router.post("/posts/:id/comments", authMiddleware(roles), controller.addComment);
router.delete("/posts/:id", authMiddleware(roles), controller.removePost);
router.put("/posts/:id", authMiddleware(roles), controller.updatePost);
router.post("/posts/:id/vote", authMiddleware(roles), controller.votePoll);
router.patch("/posts/:id/pin", authMiddleware(roles), controller.togglePin);
router.delete("/posts/:id/comments/:commentId", authMiddleware(roles), controller.removeComment);

module.exports = router;