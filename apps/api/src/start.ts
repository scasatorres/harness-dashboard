// With a database this is a deployed copy; without one, the panel of this machine.
await import(process.env.DATABASE_URL ? './start-cloud' : './start-local')

export {}
