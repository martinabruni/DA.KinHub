export type FamilyRole = 'owner' | 'member'

export type FamilyMember = {
  id: string
  name: string
  email: string | null
  role: FamilyRole
  photoUrl: string | null
}

export type Family = {
  id: string
  name: string
  myRole: FamilyRole
  members: FamilyMember[]
  /** Present only for data migrated without an ownership record. */
  ownershipSetupRequired?: boolean
}

export type FamilyResponse = { family: Family | null }
