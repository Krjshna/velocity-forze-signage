export function getAssetUrl(assetId: string): string {
  return `/api/v1/assets/${assetId}/file`
}
