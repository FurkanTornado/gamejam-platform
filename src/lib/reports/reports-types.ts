export type ReportFilters = {
  from: string | null;
  to: string | null;
  faculty: string | null;
  department: string | null;
  classYear: number | null;
  category: string | null;
};

export type ReportFilterOptions = {
  faculties: string[];
  departments: string[];
  classYears: number[];
  categories: string[];
};

export type ReportEvent = {
  id: string;
  slug: string;
  name: string;
  year: number;
};

export type ComparisonRow = {
  event_id: string;
  slug: string;
  name: string;
  year: number;
  applications: number;
  accepted: number;
  attendance_rate: number | null;
  training_minutes: number;
  team_count: number;
  submitted_team_count: number;
  valid_vote_count: number;
  income_cents: string;
  expense_cents: string;
};

export type JuryReportCounts = {
  assignedEvaluations: number;
  completedEvaluations: number;
  evaluatedGames: number;
  validVotes: number;
  invalidVotes: number;
};
