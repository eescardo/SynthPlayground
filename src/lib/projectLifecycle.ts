import { createId } from "@/lib/ids";
import { extendExplicitCompositionEndToLastNote } from "@/lib/compositionEnd";
import { createDefaultProject, createEmptyProject } from "@/lib/patch/presets";
import { createAvailableProjectName } from "@/lib/projectManagement";
import { normalizeProject } from "@/lib/projectSerde";
import { createEmptyProjectAssetLibrary, normalizeProjectAssetLibrary } from "@/lib/sampleAssetLibrary";
import { ProjectAssetLibrary } from "@/types/assets";
import { Project } from "@/types/music";

const withUpdatedTimestamp = (project: Project): Project => ({
  ...extendExplicitCompositionEndToLastNote(project),
  updatedAt: Date.now()
});

export const createProjectSnapshot = (project: Project): Project => withUpdatedTimestamp(project);

export const createNamedEmptyProject = (reservedNames: string[]): Project => {
  const nextProject = createEmptyProject();

  return {
    ...nextProject,
    name: createAvailableProjectName(reservedNames),
    updatedAt: Date.now()
  };
};

export const createClonedProject = (project: Project, name: string): Project => {
  const now = Date.now();
  return {
    ...project,
    id: createId("project"),
    name: name.trim(),
    createdAt: now,
    updatedAt: now
  };
};

export const createClearedProject = (project: Project): Project => {
  const clearedProject = createEmptyProject();

  return {
    ...clearedProject,
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: Date.now()
  };
};

export const createProjectFromDefaultTemplate = (): Project => withUpdatedTimestamp(createDefaultProject());

export const prepareImportedProject = (project: Project): Project => ({
  ...project,
  id: createId("project"),
  updatedAt: Date.now()
});

export const hydrateProjectSnapshot = (
  project: unknown,
  assets: unknown = createEmptyProjectAssetLibrary()
): { project: Project; assets: ProjectAssetLibrary } => {
  const normalizedProject = normalizeProject(project);
  const normalizedAssets = normalizeProjectAssetLibrary(assets);
  return { project: normalizedProject, assets: normalizedAssets };
};
