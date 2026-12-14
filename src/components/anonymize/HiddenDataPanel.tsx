import { Eraser, Lock } from 'lucide-react';
import { Card, Checkbox, SectionTitle } from '../ui';

export interface HiddenDataPanelProps {
  stripMetadata: boolean;
  setStripMetadata: (value: boolean) => void;
  removeAnnotations: boolean;
  setRemoveAnnotations: (value: boolean) => void;
  removeForms: boolean;
  setRemoveForms: (value: boolean) => void;
  flattenAll: boolean;
  setFlattenAll: (value: boolean) => void;
}

/** Paso 1 de Anonimizar: qué datos ocultos se eliminan del PDF. */
export function HiddenDataPanel({
  stripMetadata,
  setStripMetadata,
  removeAnnotations,
  setRemoveAnnotations,
  removeForms,
  setRemoveForms,
  flattenAll,
  setFlattenAll,
}: HiddenDataPanelProps) {
  return (
    <Card className="space-y-2.5 p-4">
      <SectionTitle
        icon={<Eraser className="h-4 w-4" />}
        title="1. Datos ocultos a eliminar"
      />
      <Checkbox
        checked={stripMetadata}
        onChange={(e) => setStripMetadata(e.target.checked)}
        label="Metadatos y fechas (Info + XMP)"
        description="Autor, título, creador, productor y campos personalizados"
      />
      <Checkbox
        checked={removeAnnotations}
        onChange={(e) => setRemoveAnnotations(e.target.checked)}
        label="Comentarios, notas y enlaces"
        description="Elimina anotaciones interactivas y sus autores"
      />
      <Checkbox
        checked={removeForms}
        onChange={(e) => setRemoveForms(e.target.checked)}
        label="Campos de formulario y sus valores"
        description="Quita datos rellenados almacenados en el formulario"
      />
      <div className="flex items-start gap-2.5 rounded-lg bg-emerald-50/80 px-2.5 py-2 text-xs text-emerald-800">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          <strong>Siempre eliminados:</strong> archivos adjuntos, JavaScript, acciones
          automáticas y revisiones anteriores del archivo.
        </span>
      </div>
      <div className="border-t border-slate-100 pt-2">
        <Checkbox
          checked={flattenAll}
          onChange={(e) => setFlattenAll(e.target.checked)}
          label="Aplanar todas las páginas a imagen"
          description="Máxima privacidad: ningún texto quedará seleccionable"
        />
      </div>
    </Card>
  );
}
