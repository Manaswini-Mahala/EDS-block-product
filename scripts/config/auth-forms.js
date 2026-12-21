import { normalizeConfiguration } from '../forms/schema.js';
import { customerIdentityLimits } from './customer-details.js';

export const authFormPolicy = Object.freeze({
  minimumPasswordLength: 8,
  maximumPasswordLength: 256,
  maximumPasswordBytes: 1024,
  ...customerIdentityLimits,
});
export const authRoutes = Object.freeze({
  login: '/login',
  register: '/register',
  'forgot-password': '/forgot-password',
  'reset-password': '/reset-password',
});
export const defaultAuthDestination = '/';
export const authLabels = Object.freeze({
  login: 'Log in',
  register: 'Create account',
  'forgot-password': 'Send Reset Link',
  'reset-password': 'Reset Password',
  forgotHeading: 'Forgot Password?',
  resetHeading: 'Reset Password',
  forgotDescription: 'Enter your email address to request a password reset link.',
  resetDescription: 'Create a new password for your account.',
  resetReceived: 'Reset link received. You can now choose a new password.',
  resetInstructions: 'Password reset instructions',
  resetLifetime: 'If eligible, reset instructions will be provided. Reset links are valid for 30 minutes.',
  backToLogin: 'Back to Login',
  forgotAccepted: 'Request received. If eligible, reset instructions will be available through the simulated delivery mechanism.',
  resetSuccess: 'Your password has been updated. You can now return to Login.',
  resetSessionUnavailable: 'Your password has been updated, but your session could not be checked. Verify your session before continuing.',
  resetMissing: 'Open a password reset link from your simulated inbox. If you refreshed this page, reopen the original link.',
  resetInvalid: 'This reset request is invalid, expired or already used. Request new instructions.',
  uncertainReset: 'The reset outcome could not be confirmed. Try logging in with your new password or request new instructions. No request was automatically repeated.',
  uncertainForgot: 'The request acknowledgement could not be confirmed. You may deliberately request new instructions.',
  remember: 'Remember me',
  forgot: 'Forgot password?',
  comingSoon: 'Coming soon',
  divider: 'or',
  signupPrompt: "Don't have an account?",
  signup: 'Sign up',
  loginPrompt: 'Already have an account?',
  pending: 'Please wait...',
  checking: 'Checking your session...',
  verify: 'Check session',
  signedIn: 'You are already signed in.',
  continue: 'Continue',
  logout: 'Sign out to use another account',
  accepted: 'Registration request received. You can now try logging in. If you already have an account, use your existing password.',
  unavailable: 'Authentication is unavailable. Check your session before trying again.',
  uncertain: 'The result could not be confirmed. Check your session before trying again. No request was automatically repeated.',
  uncertainRegistration: 'Registration acknowledgement could not be confirmed. You can try logging in or deliberately submit registration again.',
  invalidCredentials: 'The email or password is incorrect.',
  active: 'A session is already active. Sign out before using another account.',
  limited: 'Too many attempts. Please wait before trying again.',
  failed: 'The request could not be completed. Please try again.',
  authoring: 'Authentication configuration is invalid. Check the authored Mode and settings.',
  artwork: 'Artwork unavailable',
  required: 'Complete the required fields.',
});
export const authPresentation = Object.freeze({
  login: Object.freeze({
    heading: authLabels.login, description: '', success: authLabels.accepted, uncertain: authLabels.uncertain,
  }),
  register: Object.freeze({
    heading: authLabels.register, description: '', success: authLabels.accepted, uncertain: authLabels.uncertainRegistration,
  }),
  'forgot-password': Object.freeze({
    heading: authLabels.forgotHeading,
    description: authLabels.forgotDescription,
    success: authLabels.forgotAccepted,
    uncertain: authLabels.uncertainForgot,
  }),
  'reset-password': Object.freeze({
    heading: authLabels.resetHeading,
    description: authLabels.resetDescription,
    success: authLabels.resetSuccess,
    uncertain: authLabels.uncertainReset,
  }),
});
export const passwordRequirements = Object.freeze([
  Object.freeze({ id: 'length', label: `At least ${authFormPolicy.minimumPasswordLength} characters` }),
  Object.freeze({ id: 'uppercase', label: 'An uppercase letter (A-Z)' }),
  Object.freeze({ id: 'lowercase', label: 'A lowercase letter (a-z)' }),
  Object.freeze({ id: 'number', label: 'A number (0-9)' }),
]);
export const authValidationLabels = Object.freeze({
  email: 'Enter a valid email address.',
  registrationPassword: `Use ${authFormPolicy.minimumPasswordLength}-${authFormPolicy.maximumPasswordLength} characters, uppercase, lowercase and a number, within ${authFormPolicy.maximumPasswordBytes} UTF-8 bytes.`,
  loginPassword: 'Enter a password within the supported length.',
  name: `Use a name of at most ${authFormPolicy.maximumNameLength} characters without control characters.`,
  confirmation: 'Passwords must match.',
});

/** @param {string} id @param {string} label @param {import('../models/forms').FieldType} type
 * @param {number} order @param {string} autocomplete */
const field = (id, label, type, order, autocomplete) => ({
  id, label, type, order, autocomplete, required: true, span: 12, placeholder: label,
});

export const authSchemas = Object.freeze({
  login: normalizeConfiguration({
    version: 1,
    fields: [
      field('email', 'Email', 'email', 10, 'username'),
      field('password', 'Password', 'password', 20, 'current-password'),
      {
        id: 'rememberMe',
        label: authLabels.remember,
        type: 'checkbox',
        required: false,
        order: 30,
        defaultValue: false,
      },
    ],
  }),
  register: normalizeConfiguration({
    version: 1,
    fields: [
      field('fullName', 'Full name', 'text', 10, 'name'),
      field('email', 'Email', 'email', 20, 'email'),
      field('password', 'Password', 'password', 30, 'new-password'),
      field('confirmPassword', 'Confirm password', 'password', 40, 'new-password'),
    ],
  }),
  'forgot-password': normalizeConfiguration({
    version: 1,
    fields: [field('email', 'Email', 'email', 10, 'email')],
  }),
  'reset-password': normalizeConfiguration({
    version: 1,
    fields: [
      field('newPassword', 'New Password', 'password', 10, 'new-password'),
      field('confirmPassword', 'Confirm New Password', 'password', 20, 'new-password'),
    ],
  }),
});
