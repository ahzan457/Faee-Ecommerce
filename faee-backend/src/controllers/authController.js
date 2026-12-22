/* ============================================================
   FAEE — Authentication Controller
   POST /api/auth/register  → 201 { user, created }   (new account, no session, no mail)
                            → 200 { user, updated }   (existing customer refreshed, no session)
   POST /api/auth/login     → 200 { token, user }
   GET  /api/auth/me        → 200 { user }            (Bearer required)
   POST /api/auth/logout    → 200 { status: 'success' } (revokes tokens)

   Security posture:
   - passwords are hashed with bcrypt (cost 12, unique per-user salt)
   - account creation & sign-in NEVER send welcome emails or notifications
   - registration requires a strong password
   - new emails create a profile; existing customer emails can refresh their
     password with the newly entered one when credential refresh is enabled
     (development/test default via env.ALLOW_REGISTER_CREDENTIAL_REFRESH;
     production defaults to off and must opt in explicitly). Refreshing bumps
     profiles.token_version so every previously issued session is revoked.
     Admin profiles are never refreshed through this public endpoint.
   - sign-in strictly verifies email + password (unknown email and wrong
     password both fail with precise messages; a dummy bcrypt compare
     equalises timing between the unknown-email and wrong-password paths)
   - JWT is HS256-only, carries { id, email, role, tv } and is checked
     against profiles.token_version on every authenticated request, so
     signing out immediately invalidates every previously issued token
   ============================================================ */

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { admin } = require('../config/supabase');
const { env } = require('../config/env');
const { ApiError } = require('../middleware/errorHandler');

const BCRYPT_COST = 12;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;

/* A valid bcrypt hash of a throwaway string, used to equalise the
   timing of the "unknown email" branch during login. */
const DUMMY_HASH = bcrypt.hashSync('faee-timing-neutraliser', BCRYPT_COST);

const signToken = (user, tokenVersion = 0) =>
  jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role || 'customer',
      tv: Number(tokenVersion) || 0,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN, algorithm: 'HS256' },
  );

const publicUser = (user) => {
  const row = user || {};
  return {
    id: row.id || null,
    email: row.email || null,
    full_name: row.full_name || null,
    role: row.role || 'customer',
  };
};

/* Normalise malformed client payloads before validation/controller logic. */
const bodyOf = (req) => (req && req.body && typeof req.body === 'object' ? req.body : {});

/* Mirrors middleware/validation.isPassword — defense in depth so the
   controller can never persist a weak credential even if mounted directly. */
function strongPasswordError(password) {
  if (typeof password !== 'string') return 'Password must be text';
  if (password.length < 8) return 'Password must be at least 8 characters';
  if (password.length > 128) return 'Password must not exceed 128 characters';
  if (!/[A-Z]/.test(password)) return 'Password must include at least one uppercase letter';
  if (!/[a-z]/.test(password)) return 'Password must include at least one lowercase letter';
  if (!/\d/.test(password)) return 'Password must include at least one digit';
  return null;
}

/* Load the minimal credential-generation fields for an existing email. */
async function loadProfileForRegistration(email) {
  const { data, error } = await admin
    .from('profiles')
    .select('id, email, full_name, role, token_version')
    .eq('email', email)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/* Replace the stored bcrypt digest for an existing customer, preserve their
   saved display name when the new registration omits one, and bump
   token_version so every previously issued JWT is immediately invalidated. */
async function refreshExistingCustomer(existing, { passwordHash, providedName, emailLocal }) {
  const existingName = typeof existing.full_name === 'string' ? existing.full_name.trim() : '';
  const fullName = providedName.length >= 2
    ? providedName
    : (existingName.length >= 2 ? existingName : (emailLocal.length >= 2 ? emailLocal : 'FAEE Member'));
  const nextVersion = (Number(existing.token_version) || 0) + 1;

  const { data, error } = await admin
    .from('profiles')
    .update({
      password_hash: passwordHash,
      full_name: fullName,
      token_version: nextVersion,
    })
    .eq('id', existing.id)
    .select('id, email, full_name, role')
    .single();

  if (error) throw error;
  if (!data) throw new ApiError(500, 'Account could not be updated — please retry', 'account_update_failed');
  return data;
}

/* POST /api/auth/register — creates a new account or refreshes an existing
   customer's password with the newly entered one (when allowed). No token is
   issued (the user must complete a strict Sign In) and no email/notification
   is ever sent from this flow. */
const register = async (req, res) => {
  try {
    const body = bodyOf(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    /* The live profiles table treats full_name as NOT NULL. Keep the field
       optional for customers by deriving a readable display name from the
       email when no name was provided. */
    const providedName = typeof body.full_name === 'string'
      ? body.full_name.trim().slice(0, 100)
      : '';
    const emailLocal = email.split('@')[0].trim().slice(0, 100);
    const fullName = providedName.length >= 2
      ? providedName
      : (emailLocal.length >= 2 ? emailLocal : 'FAEE Member');

    if (!EMAIL_RE.test(email)) {
      throw ApiError.unprocessable('Enter a valid email address', 'validation_failed');
    }
    const passwordProblem = strongPasswordError(password);
    if (passwordProblem) {
      throw ApiError.unprocessable(passwordProblem, 'validation_failed');
    }

    /* bcrypt generates a unique salt per hash — no two accounts ever share
       the same stored digest, even for identical passwords. */
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

    const canRefreshExisting = Boolean(env.ALLOW_REGISTER_CREDENTIAL_REFRESH);
    const existing = await loadProfileForRegistration(email);
    if (existing) {
      const isCustomer = !existing.role || existing.role === 'customer';
      if (!canRefreshExisting || !isCustomer) {
        throw ApiError.conflict(
          'An account with this email already exists — please sign in with that email and your password.',
          'email_taken',
        );
      }
      const updated = await refreshExistingCustomer(existing, { passwordHash, providedName, emailLocal });
      return res.status(200).json({
        status: 'success',
        created: false,
        updated: true,
        message: 'Account updated — sign in with your new password.',
        user: publicUser(updated),
      });
    }

    const { data, error } = await admin
      .from('profiles')
      .insert([{ email, password_hash: passwordHash, full_name: fullName }])
      .select('id, email, full_name, role')
      .single();

    if (error) {
      const duplicate = error.code === '23505' || /duplicate key/i.test(String(error.message || ''));
      if (duplicate) {
        /* Concurrent CREATE ACCOUNT for the same email: refresh the winner
           instead of surfacing a stale conflict, unless policy forbids it. */
        const raced = await loadProfileForRegistration(email);
        if (raced && canRefreshExisting && (!raced.role || raced.role === 'customer')) {
          const updated = await refreshExistingCustomer(raced, { passwordHash, providedName, emailLocal });
          return res.status(200).json({
            status: 'success',
            created: false,
            updated: true,
            message: 'Account updated — sign in with your new password.',
            user: publicUser(updated),
          });
        }
        throw ApiError.conflict(
          'An account with this email already exists — please sign in with that email and your password.',
          'email_taken',
        );
      }
      throw error;
    }
    if (!data) throw new ApiError(500, 'Account could not be created — please retry', 'account_create_failed');

    return res.status(201).json({
      status: 'success',
      created: true,
      updated: false,
      message: 'Account created — please sign in with your email and password.',
      user: publicUser(data),
    });
  } catch (err) {
    if (err instanceof ApiError) {
      return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    }
    throw err; // forwarded to errorHandler via asyncWrap
  }
};

/* POST /api/auth/login — strict email + password verification. Never
   auto-logs in, never bypasses the password check, never sends mail. */
const login = async (req, res) => {
  try {
    const body = bodyOf(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password) {
      throw ApiError.unauthorized('Enter your email and password to sign in', 'credentials_required');
    }

    const { data, error } = await admin
      .from('profiles')
      .select('id, email, password_hash, full_name, role, token_version')
      .eq('email', email)
      .maybeSingle();

    if (error) throw error;

    if (!data || typeof data.password_hash !== 'string') {
      await bcrypt.compare(password, DUMMY_HASH); // timing equaliser
      throw new ApiError(401, 'No account exists for this email — please create an account first', 'account_not_found');
    }

    const isMatch = await bcrypt.compare(password, data.password_hash);
    if (!isMatch) {
      throw new ApiError(401, 'Incorrect password — please check your password and try again', 'invalid_password');
    }

    const token = signToken(data, data.token_version || 0);

    return res.status(200).json({
      status: 'success',
      message: 'Signed in.',
      token,
      user: publicUser(data),
    });
  } catch (err) {
    if (err instanceof ApiError) {
      return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    }
    throw err;
  }
};

/* GET /api/auth/me — requireAuth has already verified the JWT against the
   live profile + token_version, so this returns the authoritative account. */
const me = async (req, res) => res.status(200).json({
  status: 'success',
  user: publicUser(req.user),
});

/* POST /api/auth/logout — bumps token_version, immediately revoking every
   token issued before this sign-out. Re-entering requires signing in again
   with the exact matching email and password. */
const logout = async (req, res) => {
  try {
    const currentVersion = Number(req.user && req.user.tokenVersion) || 0;
    const { error } = await admin
      .from('profiles')
      .update({ token_version: currentVersion + 1 })
      .eq('id', req.user.id)
      .eq('token_version', currentVersion);

    if (error) throw error;

    return res.status(200).json({ status: 'success', message: 'Signed out.' });
  } catch (err) {
    if (err instanceof ApiError) {
      return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    }
    throw err;
  }
};

module.exports = { register, login, me, logout, signToken };
