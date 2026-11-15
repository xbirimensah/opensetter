/** One entry of the account switcher: an account the user is a member of. */
export type WorkspaceSummary = {
  id: string;
  name: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
  instagramUsername: string | null;
};
