import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { WLTPatient } from '../types'
import { useAuth } from './AuthContext'

interface PatientCtx {
  selected:   WLTPatient | null
  setSelected: (p: WLTPatient | null) => void
}

const Ctx = createContext<PatientCtx>({ selected: null, setSelected: () => {} })

export function PatientProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<WLTPatient | null>(null)
  const { doctor } = useAuth()
  // Never carry a selected patient over to a different (or signed-out) user.
  useEffect(() => { setSelected(null) }, [doctor?.id])
  return <Ctx.Provider value={{ selected, setSelected }}>{children}</Ctx.Provider>
}

export function usePatient() {
  return useContext(Ctx)
}
