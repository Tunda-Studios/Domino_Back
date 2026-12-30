const mongoose  = require('mongoose');
const validator = require('validator');
const bcryptjs  = require('bcryptjs');
const crypto    = require('crypto');

// ---------- Social login providers (Google / Facebook / Microsoft) ----------
const ProviderSchema = new mongoose.Schema({
  provider: {
    type: String,
    enum: ['google', 'facebook', 'microsoft'],
    required: true,
  },
  providerId: {
    type: String,
    required: true,
  },
  email: {
    type: String,
  },
}, { _id: false });

const userSchema = new mongoose.Schema(
  {
    friendCode: {type:String,unique:true,sparse:true},
    // Optional public ID (besides Mongo _id)
    id: {
      type: String,
      unique: true,
      sparse: true,
    },

    firstName: {
      type: String,
    },

    lastName: {
      type: String,
    },

    // Legacy profiles may share a display name. Claim new names atomically.
    nameClaimed: Boolean,
    // Visible in Unity + Domino game
    displayName: {
      type: String,
      required: [true, 'Display name is required'],
    },

    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      validate: [validator.isEmail, 'Invalid email'],
    },

    password: {
      type: String,
      required: [true, 'Password is required'],
      select: false, // never return the password hash
    },

    profilePicture: {
      type: String,
    },

    username: {
      type: String,
      unique: true,
      required: [true, 'Username is required'],
      trim: true,
    },

    // Social auth accounts for linking
    providers: {
      type: [ProviderSchema],
      default: [],
    },

    // Email verification
    sessionVersion:{type:Number,default:0},
    isVerified: {
      type: Boolean,
      default: false,
    },
    preferences: {
      avatar: { type: Number, default: 0, min: 0, max: 3 },
      highlightMoves: { type: Boolean, default: true },
      showFinishers: { type: Boolean, default: true },
      showPlacements: Boolean,
      dailyReminders: { type: Boolean, default: true },
      soundEnabled: { type: Boolean, default: true },
    },
    pushTokens: {
      type: [{
        token: { type: String, required: true },
        platform: { type: String, enum: ['android', 'ios', 'web', 'desktop'], default: 'android' },
        updatedAt: { type: Date, default: Date.now },
      }],
      default: [],
      select: false,
    },
    mutedUntil: { type: Date },
    bannedUntil: { type: Date },
    blockedUsers: { type: [String], default: [] },
    verificationToken: {
      type: String,
      select: false,
    },
    verificationTokenExpire: {
      type: Date,
    },

    // Password reset fields
    passwordResetToken: {
      type: String,
      select: false,
    },
    passwordResetExpires: {
      type: Date,
    },
  },
  { timestamps: true },
);




const nameCollation={locale:'en',strength:2,normalization:true};
userSchema.index({displayName:1,_id:1},{name:'player_name_lookup',collation:nameCollation});
userSchema.index({displayName:1,nameClaimed:1},{
  name:'claimed_player_name',unique:true,collation:nameCollation,partialFilterExpression:{nameClaimed:true}
});
userSchema.statics.nameCollation=nameCollation;
userSchema.statics.validName=name=>typeof name==='string' && /^[\p{L}\p{N} _.-]{2,16}$/u.test(name);
userSchema.statics.byName=function(displayName){
  return this.find({displayName},'_id isVerified').collation(nameCollation).limit(2).lean();
};

// Password hashing
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();

  try {
    const salt = await bcryptjs.genSalt(10);
    this.password = await bcryptjs.hash(this.password, salt);
    next();
  } catch (err) {
    next(err);
  }
});



// Instance Methods
// Validate password for login
userSchema.methods.comparePassword = function (inputPassword) {
  return bcryptjs.compare(inputPassword, this.password);
};

// Email verification token
userSchema.methods.generateVerificationToken = function () {
  const token = crypto.randomBytes(32).toString('hex');
  this.verificationToken = crypto.createHash('sha256').update(token).digest('hex');
  this.verificationTokenExpire = Date.now() + 60 * 60 * 1000; // 1 hour
  return token;
};

// Password reset token
userSchema.methods.getResetPasswordToken = function () {
  const resetToken = crypto.randomBytes(32).toString('hex');

  this.passwordResetToken = crypto
    .createHash('sha256')
    .update(resetToken)
    .digest('hex');

  this.passwordResetExpires = Date.now() + 15 * 60 * 1000; // 15 minutes
  return resetToken;
};


module.exports = mongoose.model('User', userSchema);
