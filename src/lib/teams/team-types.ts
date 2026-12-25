export type TeamRoleType = "programmer" | "designer" | "other";

export type TeamSettings = {
  teamCount: number;
  minMembers: number;
  maxMembers: number;
  minProgrammers: number;
  minDesigners: number;
  roleCategories: Record<string, TeamRoleType>;
  revision: number;
};

export type TeamCandidate = {
  userId: string;
  name: string;
  category: string | null;
  roleType: TeamRoleType | null;
  roleSource: "application" | "organizer" | "missing";
  currentTeamId?: string | null;
};

export type TeamAssignment = {
  teamIndex: number;
  members: Array<Pick<TeamCandidate, "userId" | "name" | "roleType">>;
};

export type CreativeInput = {
  kind: "concept" | "color" | "sentence";
  count: number;
};

export type CreativeInputEntry = {
  kind: CreativeInput["kind"];
  values: string[];
};

export const TEAM_ROLES: readonly TeamRoleType[] = [
  "programmer",
  "designer",
  "other",
];
