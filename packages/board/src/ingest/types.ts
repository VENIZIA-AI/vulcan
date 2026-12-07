/** What a request with a good token may do; `origin` once the token is bound. */
export interface IIngestGrant {
  id: string;
  projects: string[];
  origin?: string;
}

/** A token as the owner lists it: never the token itself. */
export interface IIngestToken extends IIngestGrant {
  created: string;
  revoked?: string;
}

/** What a register answers: the numbers the sender keeps, and those it must move. */
export interface IIngestRegistered {
  taken: number[];
  aliased: { from: string; to: string }[];
}
