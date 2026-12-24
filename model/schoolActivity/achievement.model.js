const mongoose = require("mongoose");
const { getAcademicSession } = require("../../utils/academicSession");

const achievementSchema = new mongoose.Schema(
  {
    school:             { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    studentName:        { type: String, required: true, trim: true },
    className:          { type: String, trim: true, default: "" },
    section:            { type: String, trim: true, default: "" },
    rollNo:             { type: String, trim: true, default: "" },
    eventName:          { type: String, required: true, trim: true },
    activityType:       { type: String, required: true, trim: true },
    date:               { type: Date, default: Date.now },
    position:           { type: String, trim: true, default: "" },
    level:              { type: String, enum: ["School", "Inter-School", "District", "State", "National", "International"], default: "School" },
    hostedBy:           { type: String, trim: true, default: "" },
    description:        { type: String, trim: true, default: "" },
    certificateImage:   { type: String, default: "" },
    photo:              { type: String, default: "" },
    status:             { type: String, enum: ["Active", "Inactive"], default: "Active" },
    session:            { type: String, default: getAcademicSession },
  },
  { timestamps: true }
);

achievementSchema.index({ school: 1, date: -1 });

module.exports = mongoose.model("ActivityAchievement", achievementSchema);
