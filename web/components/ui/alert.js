import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const alertVariants = cva(
  'relative grid w-full gap-y-1 rounded-md border px-4 py-3 text-sm [&>svg]:absolute [&>svg]:left-4 [&>svg]:top-3.5 [&>svg]:size-4 [&>svg~*]:pl-7',
  {
    variants: {
      variant: {
        default: 'bg-background text-foreground',
        destructive: 'border-danger/30 bg-danger-soft text-danger',
        success: 'border-success/30 bg-success-soft text-success',
        info: 'border-info/30 bg-info-soft text-info',
        warning: 'border-warning/30 bg-warning-soft text-warning'
      }
    },
    defaultVariants: {
      variant: 'default'
    }
  }
);

function Alert({ className, variant, ...props }) {
  return <div data-slot="alert" role="alert" className={cn(alertVariants({ variant, className }))} {...props} />;
}

function AlertTitle({ className, ...props }) {
  // eslint-disable-next-line jsx-a11y/heading-has-content -- the content is passed in as children
  return <h5 data-slot="alert-title" className={cn('font-medium leading-none', className)} {...props} />;
}

function AlertDescription({ className, ...props }) {
  return <div data-slot="alert-description" className={cn('text-sm [&_p]:leading-relaxed', className)} {...props} />;
}

export { Alert, AlertDescription, AlertTitle, alertVariants };
