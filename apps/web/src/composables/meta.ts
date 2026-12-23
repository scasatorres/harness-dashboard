import type { MetaResponse } from '@harness-dashboard/shared'
import { inject, type InjectionKey } from 'vue'
import type { ResourceHandle } from './useResource'

export const META: InjectionKey<ResourceHandle<MetaResponse>> = Symbol('meta')

export const useMeta = () => inject(META)!
