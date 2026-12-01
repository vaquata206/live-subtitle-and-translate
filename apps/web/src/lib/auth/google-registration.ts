export type GoogleRegistrationProfile = {
  email: string;
  name: string | null;
  picture: string | null;
};

export function createGoogleUserValues(
  profile: GoogleRegistrationProfile,
  emailVerified = new Date(),
  roleId?: string,
) {
  return {
    email: profile.email,
    emailVerified,
    name: profile.name,
    image: profile.picture,
    role: 'user' as const,
    roleId,
  };
}
