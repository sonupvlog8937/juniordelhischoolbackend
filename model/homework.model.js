const mongoose = require("mongoose");

const homeworkSchema = new mongoose.Schema({
  school: { type: mongoose.Schema.ObjectId, ref: "School", required: true },
  class: { type: mongoose.Schema.ObjectId, ref: "Class", required: true },
  section: { type: mongoose.Schema.ObjectId, ref: "Section", default: null },
  subject: { type: mongoose.Schema.ObjectId, ref: "Subject", required: true },
  teacher: { type: mongoose.Schema.ObjectId, ref: "Teacher", default: null },
  assignedByName: { type: String, default: "" },
  title: { type: String, required: true },
  description: { type: String, required: true },
  homework_date: { type: Date, required: true },
  submission_date: { type: Date, required: true },
  attachment: { type: String, default: "" },
  attachmentName: { type: String, default: "" },
  marks: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: ["Active", "Completed", "Expired"], default: "Active" },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Homework", homeworkSchema);
