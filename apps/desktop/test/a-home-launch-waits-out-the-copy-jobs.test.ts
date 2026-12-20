import { expect, it } from 'vitest'
import { createLaunchRegistry, type Launch } from '../src/main/runtime/launch-registry'
import { HomeLaunchesAndSignIns } from '../src/main/runtime/host-split/home-launches-and-sign-ins'
import { profileSignInKey } from '../src/main/runtime/host-split/sign-ins'

function aHomeOwner() {
  const launches = createLaunchRegistry()
  const homeLaunches = new Map<Launch, { key: string; uncertain?: boolean }>()
  const homeCopyJobs = new Map<string, Promise<void>>()
  const owner = new HomeLaunchesAndSignIns(
    () => ({}) as never,
    {
      launches: () => launches,
      homeLaunches: () => homeLaunches,
      homeCopyJobs: () => homeCopyJobs,
    } as never,
  )
  return { owner, launches, homeLaunches, homeCopyJobs }
}

const aMoment = () => new Promise((resolve) => setTimeout(resolve, 10))

it('opens a launch under the asked label and records it against the profile home', async () => {
  const { owner, launches, homeLaunches } = aHomeOwner()
  const launch = await owner.openHomeLaunch('claude', 'default', 'claude sign-in check')
  expect(launch.what).toBe('claude sign-in check')
  expect(launches.size).toBe(1)
  expect(homeLaunches.get(launch)).toEqual({ key: profileSignInKey('claude', 'default') })
})

it('waits out a copy job for the home, and the one that takes its place, before it opens', async () => {
  const { owner, launches, homeCopyJobs } = aHomeOwner()
  const key = profileSignInKey('codex', 'second')
  let endFirst!: () => void
  let endSuccessor!: () => void
  homeCopyJobs.set(key, new Promise<void>((resolve) => (endFirst = resolve)))
  const asked = owner.openHomeLaunch('codex', 'second', 'codex model probe')
  await aMoment()
  expect(launches.size).toBe(0)
  homeCopyJobs.set(key, new Promise<void>((resolve) => (endSuccessor = resolve)))
  endFirst()
  await aMoment()
  expect(launches.size).toBe(0)
  homeCopyJobs.delete(key)
  endSuccessor()
  expect((await asked).what).toBe('codex model probe')
  expect(launches.size).toBe(1)
})

it('is not held by a copy job for another profile', async () => {
  const { owner, homeCopyJobs } = aHomeOwner()
  homeCopyJobs.set(profileSignInKey('claude', 'other'), new Promise<void>(() => {}))
  const launch = await owner.openHomeLaunch('claude', 'default', 'claude model probe')
  expect(launch.what).toBe('claude model probe')
})

it('is refused once the app is closing, after any wait for a copy job', async () => {
  const { owner, launches, homeCopyJobs } = aHomeOwner()
  const key = profileSignInKey('claude', 'default')
  let end!: () => void
  homeCopyJobs.set(key, new Promise<void>((resolve) => (end = resolve)))
  const asked = owner.openHomeLaunch('claude', 'default', 'claude model probe')
  const refused = expect(asked).rejects.toThrow('shutting down')
  await aMoment()
  launches.closeAdmission()
  homeCopyJobs.delete(key)
  end()
  await refused
})
