import { ActionRow, Button } from '../ui-kit';

type PlaceButtonProps = {
    /** Whether Place is armed on what it places. */
    placing: boolean;
    /** Arms Place, or disarms it; absent until the scene has loaded. */
    onPlace?: () => void;
};

/**
 * Place, for a volume or one of its shapes: armed, a click in the view puts it there and dragging
 * out sizes it.
 */
const PlaceButton = ({ placing, onPlace }: PlaceButtonProps) => (
    <ActionRow>
        <Button
            icon="place"
            variant={placing ? 'primary' : undefined}
            disabled={!onPlace}
            title={
                placing
                    ? 'Click in the view to put it there; drag out to size it. Escape leaves it as it is.'
                    : 'Put it where you click in the view, sized by dragging out'
            }
            onClick={onPlace}
        >
            {placing ? 'Placing…' : 'Place'}
        </Button>
    </ActionRow>
);

export { PlaceButton };
