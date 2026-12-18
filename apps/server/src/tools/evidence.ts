import type { AnnotationId, MaterialId } from "@hayzen/contracts";

/** Internal provenance from the same clipped rows placed in a tool's data payload. */
export interface ToolEvidence {
  readonly annotationIds?: readonly AnnotationId[];
  readonly materialPages?: readonly { materialId: MaterialId; pageNumber: number }[];
}

interface AnnotationTextEvidence {
  readonly id: AnnotationId;
  readonly quote?: string;
  readonly comment?: string;
  readonly ocrText?: string;
}

export function annotationEvidence(rows: readonly AnnotationTextEvidence[]): AnnotationId[] {
  return rows.flatMap(({ id, quote, comment, ocrText }) =>
    [quote, comment, ocrText].some((text) => text?.trim()) ? [id] : [],
  );
}

interface MaterialTextEvidence {
  readonly materialId: MaterialId;
  readonly pageNumber: number;
  readonly text: string;
}

/** Only returned page text authorizes evidence; titles, page indexes and absent pages do not. */
export function materialPageEvidence(
  rows: readonly MaterialTextEvidence[],
): NonNullable<ToolEvidence["materialPages"]> {
  return rows.flatMap(({ materialId, pageNumber, text }) =>
    text.trim() ? [{ materialId, pageNumber }] : [],
  );
}
