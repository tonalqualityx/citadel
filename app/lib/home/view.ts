/**
 * Which first screen a user's home_view opens, and whether the Home screen's features are on (task 5a0a0348; Quest
 * Board spec 2.6 and 3.19, ~/Documents/projects/quest-board/architecture.md). Pure, safe on server and client.
 *
 * - overlook: the Overlook, and no Home screen features.
 * - home: today's HomeScreen.
 * - quest: the Quest Board (the owner only). It keeps everything home turns on (the /api/home routes the board's Send and
 *   ?view=home use, the keeper, owed replies, the folded sidebar, no bot mention notices), so moving Mike from home to
 *   quest changes his first screen and nothing else.
 * - hub: dashboard version C (the owner only; task cc3d78d9, ~/Documents/projects/dashboard-version-c/work/architecture.md
 *   8.3). Like quest it keeps every Home feature on; `?view=quest` still opens the Quest Board.
 */

export type HomeViewValue = 'overlook' | 'home' | 'quest' | 'hub';

export function homeFeaturesOn(view: string | null | undefined): boolean {
  return view === 'home' || view === 'quest' || view === 'hub';
}
