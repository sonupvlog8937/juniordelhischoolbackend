const mongoose = require("mongoose");

const reminderRecipientSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, default: null },
    studentName: { type: String, default: "", trim: true },
    username: { type: String, default: "", trim: true },
    className: { type: String, default: "", trim: true },
    section: { type: String, default: "", trim: true },
    contactNo: { type: String, default: "", trim: true },
    balance: { type: Number, default: 0 },
  },
  { _id: false }
);

// Fee Reminder - fee reminder notices/messages drafted or sent for students/classes
const feeReminderSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
    title: { type: String, required: true, trim: true },
    message: { type: String, default: "", trim: true },
    channel: {
      type: String,
      enum: ["Notice Board", "SMS", "WhatsApp", "Email", "In-App", "Print"],
      default: "SMS",
    },
    className: { type: String, default: "", trim: true },
    session: { type: String, default: "", trim: true },
    dueDate: { type: Date },
    recipientsCount: { type: Number, default: 0, min: 0 },
    totalBalanceNotified: { type: Number, default: 0, min: 0 },
    recipients: { type: [reminderRecipientSchema], default: [] },
    sentBy: { type: String, default: "", trim: true },
    sentAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ["Draft", "Scheduled", "Sent"],
      default: "Draft",
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

feeReminderSchema.index({ school: 1, status: 1 });

module.exports = mongoose.model("FeeReminder", feeReminderSchema);
