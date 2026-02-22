// Platform roles: user, admin, and provider service types (role = dashboard type)
const PROVIDER_SERVICE_ROLES = [
  'doctor',
  'nurse',
  'compounder',
  'massage_therapist',
  'physiotherapist',
  'ambulance',
];

const ALL_USER_ROLES = ['user', 'admin', ...PROVIDER_SERVICE_ROLES];

function isProviderRole(role) {
  return role && (role === 'provider' || PROVIDER_SERVICE_ROLES.includes(role));
}

module.exports = {
  PROVIDER_SERVICE_ROLES,
  ALL_USER_ROLES,
  isProviderRole,
};
