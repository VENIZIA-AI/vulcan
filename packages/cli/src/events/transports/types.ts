import type { TConstValue } from '../../common/index.ts';
import type { TransportLevels, TransportTypes, UdpFamilies } from './constants.ts';

export type TTransportType = TConstValue<typeof TransportTypes>;
export type TUdpFamily = TConstValue<typeof UdpFamilies>;

/** a-z, 0-9 and '-', 1 to 24 characters, starting with a letter; unique in the list. Checked in the config schema, not in SQL. */
export type TTransportName = string;

/** How loud a finding about the transports is: it fails the doctor, warns, or is a note. */
export type TTransportLevel = TConstValue<typeof TransportLevels>;

export interface ITransportProblem {
  level: TTransportLevel;
  name: string;
  message: string;
}
