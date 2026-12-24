// models/Notice.js
const mongoose = require("mongoose");

const NoticeSchema = new mongoose.Schema({
  school:{type:mongoose.Schema.ObjectId, ref:'School'},
  title: { type: String, required: true },
  message: { type: String, required: true },
  audience: { type: String, enum: ["student", "teacher"], required: true },
  classIds: [{ type: mongoose.Schema.ObjectId, ref: "Class" }],
  classNames: [{ type: String, trim: true }],
  sectionIds: [{ type: mongoose.Schema.ObjectId, ref: "Section" }],
  sectionNames: [{ type: String, trim: true }],
  date: { type: Date, default: Date.now }
});

module.exports = mongoose.model("Notice", NoticeSchema);
