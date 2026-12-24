import { Router, type Express } from 'express'
import { localSession, type SessionController } from '../controllers/session'
import { signInBody } from '../middleware/body'
import { sameOrigin } from '../middleware/same-origin'

/** `/session` of the deployed app: who is in, sign in with a Google token, and sign out. */
export function sessionRoutes(controller: SessionController) {
  const routes = Router()
  routes.get('/session', controller.state)
  routes.post('/session', sameOrigin, signInBody, controller.signIn)
  routes.delete('/session', sameOrigin, controller.signOut)
  return routes
}

export function localSessionRoutes(app: Express) {
  app.get('/api/session', localSession)
}
