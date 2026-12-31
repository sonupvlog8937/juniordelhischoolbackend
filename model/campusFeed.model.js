const mongoose = require("mongoose");

const commentSchema = new mongoose.Schema({
  authorId: { type: mongoose.Schema.ObjectId, required: true },
  authorName: { type: String, default: "Campus member" },
  text: { type: String, required: true, trim: true },
  createdAt: { type: Date, default: Date.now },
}, { _id: true });

const campusFeedSchema = new mongoose.Schema({
  school: { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
  authorId: { type: mongoose.Schema.ObjectId, required: true },
  authorName: { type: String, default: "Campus member" },
  authorUsername: { type: String, default: "" },
  authorRole: { type: String, default: "Student" },
  content: { type: String, required: true, trim: true, maxlength: 2000 },
  postType: { type: String, enum: ["general", "event", "announcement", "poll"], default: "general" },
  media: [{
    type: { type: String, enum: ["image", "video", "document"], default: "image" },
    url: { type: String, required: true },
    caption: { type: String },
    fileName: { type: String, default: "" },
    mimeType: { type: String, default: "" },
  }],
  eventRef: { type: mongoose.Schema.ObjectId, ref: "Event" },
  poll: {
    question: { type: String, trim: true, maxlength: 300 },
    options: [{
      text: { type: String, required: true, trim: true, maxlength: 120 },
      votes: [{ type: mongoose.Schema.ObjectId }],
    }],
    endsAt: { type: Date },
    allowMultiple: { type: Boolean, default: false },
  },
  tags: [{ type: String, trim: true, lowercase: true }],
  likes: [{ type: mongoose.Schema.ObjectId }],
  comments: [commentSchema],
  visibility: { type: String, enum: ["school", "staff", "class"], default: "school" },
  targetClassIds: [{ type: mongoose.Schema.ObjectId, ref: "Class" }],
  targetClassNames: [{ type: String, trim: true }],
  isPinned: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

campusFeedSchema.index({ school: 1, createdAt: -1 });
campusFeedSchema.index({ school: 1, authorId: 1, isPinned: -1, createdAt: -1 });
campusFeedSchema.index({ school: 1, postType: 1 });
campusFeedSchema.index({ school: 1, isPinned: 1, createdAt: -1 });
campusFeedSchema.index({ school: 1, visibility: 1, targetClassIds: 1, createdAt: -1 });

campusFeedSchema.pre("save", function(next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model("CampusFeed", campusFeedSchema);