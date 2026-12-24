const mongoose = require("mongoose");

const studentTimetableSchema = new mongoose.Schema({
  school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true },
  class: { type: mongoose.Schema.Types.ObjectId, ref: "Class", required: true },
  section: { type: mongoose.Schema.Types.ObjectId, ref: "Section", default: null },
  period: { type: mongoose.Schema.Types.ObjectId, ref: "Period", required: true },
  day: { type: String, required: true, trim: true },
  subject: { type: mongoose.Schema.Types.ObjectId, ref: "Subject", required: true },
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: "Teacher", required: true },
}, { timestamps: true });

studentTimetableSchema.index(
  { school: 1, class: 1, section: 1, period: 1, day: 1 },
  { unique: true }
);

module.exports = mongoose.model("StudentTimetable", studentTimetableSchema);
