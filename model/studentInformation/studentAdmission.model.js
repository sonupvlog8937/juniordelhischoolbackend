const mongoose = require('mongoose');

const studentAdmissionSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    username: { type: String, default: '', trim: true },
    admissionSession: { type: String, default: '', trim: true },
    studentStatus: { type: String, default: 'CURRENTLY STUDYING', trim: true },
    admissionNo: { type: String, required: true, trim: true },
    apaarId: { type: String, default: '', trim: true },
    penNumber: { type: String, default: '', trim: true },
    registrationNo: { type: String, default: '', trim: true },
    ledgerFolioNo: { type: String, default: '', trim: true },
    biometricId: { type: String, default: '', trim: true },
    biometricShift: { type: String, default: '', trim: true },
    rollNumber: { type: String, default: '', trim: true },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, default: '', trim: true },
    photo: { type: String, default: '' },
    aadharNumber: { type: String, default: '', trim: true },
    class: { type: mongoose.Schema.Types.ObjectId, ref: 'Class', required: true },
    section: { type: String, default: '', trim: true },
    additionalClasses: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Class' }],
    additionalSubjects: [{
      subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', default: null },
      subjectName: { type: String, required: true, trim: true },
      type: { type: String, enum: ['Optional', 'Additional'], default: 'Additional' },
    }],
    studentType: { type: String, default: 'None', trim: true },
    gender: { type: String, default: '', trim: true },
    nationality: { type: String, default: 'Indian', trim: true },
    dateOfBirth: { type: Date },
    admissionDate: { type: Date, default: Date.now },
    category: { type: String, default: '', trim: true },
    religion: { type: String, default: '', trim: true },
    caste: { type: String, default: '', trim: true },
    disability: { type: String, default: '', trim: true },
    whatsappNumber: { type: String, default: '', trim: true },
    smsNumber: { type: String, default: '', trim: true },
    otherNumber: { type: String, default: '', trim: true },
    mobileNumber: { type: String, default: '', trim: true },
    alternateMobileNumber: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true },
    bloodGroup: { type: String, default: '', trim: true },
    height: { type: String, default: '', trim: true },
    weight: { type: String, default: '', trim: true },
    house: { type: String, default: '', trim: true },
    fatherName: { type: String, default: '', trim: true },
    motherName: { type: String, default: '', trim: true },
    guardianName: { type: String, default: '', trim: true },
    address: { type: String, default: '', trim: true },
    permanentAddress: { type: String, default: '', trim: true },
    city: { type: String, default: '', trim: true },
    state: { type: String, default: '', trim: true },
    country: { type: String, default: 'India', trim: true },
    pincode: { type: String, default: '', trim: true },
    additionalInfo: { type: String, default: '', trim: true },
    healthAllergies: { type: String, default: '', trim: true },
    recentMedicalIssues: { type: String, default: '', trim: true },
    
    // Transport Details
    modeOfTransport: { type: String, default: 'Self', trim: true },
    transportEnabled: { type: Boolean, default: false },
    route: { type: mongoose.Schema.Types.ObjectId, ref: 'Route', default: null },
    pickupPoint: { type: String, default: '', trim: true },
    transportFeesMonth: { type: String, default: '', trim: true },
    
    // Hostel Details
    hostelRoomType: { type: String, default: '', trim: true },
    hostelEnabled: { type: Boolean, default: false },
    hostel: { type: mongoose.Schema.Types.ObjectId, ref: 'Hostel', default: null },
    roomNumber: { type: String, default: '', trim: true },
    
    // Fees Details
    feesDetails: [{
      className: { type: String, default: '' },
      totalAmount: { type: Number, default: 0 },
      feeItems: [{
        feesType: { type: String, default: '' },
        dueDate: { type: Date },
        amount: { type: Number, default: 0 },
      }]
    }],
    
    // Login Credentials References
    studentUser: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', default: null },
    parentUser: { type: mongoose.Schema.Types.ObjectId, ref: 'Parent', default: null },
    
    // Store plain passwords for display (encrypted passwords are in User models)
    studentPassword: { type: String, default: '' },
    parentPassword: { type: String, default: '' },
    
    status: { type: String, enum: ['Active', 'Inactive'], default: 'Active' },

    // Disable Details
    isDisabled: { type: Boolean, default: false, index: true },
    disableReason: { type: String, default: '', trim: true },
    disabledAt: { type: Date, default: null },
  },
  { timestamps: true }
);

studentAdmissionSchema.index({ school: 1, admissionNo: 1 }, { unique: true });

module.exports = mongoose.model('StudentAdmission', studentAdmissionSchema);
