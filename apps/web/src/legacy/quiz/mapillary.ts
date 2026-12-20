/** The local server saves image bytes, not expiring Graph URLs. */
export async function photoUrl(imageId: string): Promise<string> {
  return "/local/photo/" + encodeURIComponent(imageId);
}
