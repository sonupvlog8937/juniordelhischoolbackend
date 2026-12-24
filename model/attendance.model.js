const mongoose = require('mongoose');

const attendanceSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.ObjectId, ref: 'School', index: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', default: null },
    studentAdmission: { type: mongoose.Schema.Types.ObjectId, ref: 'StudentAdmission', default: null, index: true },
    class: { type: mongoose.Schema.ObjectId, ref: 'Class' },
    section: { type: String, default: '', trim: true },
    date: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ['Present', 'Absent', 'Half Day', 'Late', 'Holiday'],
      default: 'Absent',
    },
  },
  { timestamps: true }
);

attendanceSchema.index({ school: 1, date: 1, studentAdmission: 1 });

module.exports = mongoose.model('Attendance', attendanceSchema);
