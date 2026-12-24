const mongoose = require("mongoose");

const eventSchema = new mongoose.Schema({
  school: { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
  title: { type: String, required: true, trim: true },
  description: { type: String, trim: true },
  date: { type: Date, required: true },
  endDate: { type: Date },
  time: { type: String },
  location: { type: String, trim: true },
  organizer: { 
    id: { type: mongoose.Schema.ObjectId, required: true },
    name: { type: String, required: true }
  },
  category: { 
    type: String, 
    enum: ["academic", "sports", "cultural", "workshop", "meeting", "holiday", "exam", "other"],
    default: "other"
  },
  image: { type: String },
  attendees: [{
    userId: { type: mongoose.Schema.ObjectId },
    name: { type: String },
    rsvpStatus: { type: String, enum: ["going", "interested", "not_going"], default: "interested" },
    respondedAt: { type: Date, default: Date.now }
  }],
  maxAttendees: { type: Number },
  isPublic: { type: Boolean, default: true },
  tags: [{ type: String, trim: true, lowercase: true }],
  status: { type: String, enum: ["upcoming", "ongoing", "completed", "cancelled"], default: "upcoming" },
  createdBy: { type: mongoose.Schema.ObjectId, required: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

eventSchema.index({ school: 1, date: 1 });
eventSchema.index({ school: 1, status: 1, date: 1 });
eventSchema.index({ school: 1, category: 1 });

eventSchema.pre("save", function(next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model("Event", eventSchema);
