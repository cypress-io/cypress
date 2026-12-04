import { getMachineId } from '@packages/data-context/src/util/machineId'

export async function machineId (): Promise<string | null> {
  return getMachineId()
}
