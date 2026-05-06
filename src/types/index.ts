/** Diagnostic step structure stored as JSON in DiagnosticProcedure.steps */
export interface DiagnosticStep {
  stepNumber: number;
  instruction: string;
  expectedResult?: string;
  ifPass?: string;
  ifFail?: string;
  notes?: string;
  safetyWarning?: string;
}

/** Part used in a repair, as submitted via log_repair tool */
export interface RepairPartInput {
  partNumber: string;
  description: string;
  quantity?: number;
  unitCost?: number;
  supplier?: string;
}

/** Pressure-temperature data point for refrigerant charts */
export interface PTDataPoint {
  tempF: number;
  psig: number;
}
