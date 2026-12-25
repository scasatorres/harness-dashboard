/** Limits of POST /api/ingest, shared by the server and the sync client. */
export const INGEST_LIMITS = {
  /** Below the 4.5 MB request limit of serverless hosts. */
  bytes: 4_000_000,
  sessions: 100,
  quota: 1000,
  defectRows: 4000,
  /** Rows of each note of learnings, characters of each of its texts and projects of a row. */
  learningRows: 500,
  learningText: 1000,
  learningProjects: 20,
  parts: 5000,
  usage: 2000,
  skills: 2000,
  prs: 200,
  models: 100,
  names: 2000,
  /** Characters of names, such as projects, agents, skills and models. */
  name: 200,
  title: 500,
  url: 500,
} as const

export const MIN_TOKEN_LENGTH = 32
