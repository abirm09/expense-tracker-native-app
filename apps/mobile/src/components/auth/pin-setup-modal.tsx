import * as React from 'react';
import { Animated, Modal, View } from 'react-native';

import { PinScreen } from '@/components/auth/pin-screen';
import { useAuth } from '@/context/auth-context';

interface PinSetupModalProps {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

function AnimatedStepContainer({
  children,
  stepKey,
}: {
  children: React.ReactNode;
  stepKey: string;
}) {
  const [fadeAnim] = React.useState(() => new Animated.Value(0));
  const [slideAnim] = React.useState(() => new Animated.Value(20));

  React.useEffect(() => {
    fadeAnim.setValue(0);
    slideAnim.setValue(20);

    const animation = Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 250,
        useNativeDriver: true,
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 250,
        useNativeDriver: true,
      }),
    ]);

    animation.start();
    return () => animation.stop();
  }, [stepKey, fadeAnim, slideAnim]);

  return (
    <Animated.View
      style={{
        flex: 1,
        opacity: fadeAnim,
        transform: [{ translateX: slideAnim }],
      }}>
      {children}
    </Animated.View>
  );
}

export function PinSetupModal({ visible, onClose, onSuccess }: PinSetupModalProps) {
  const { setAppPin, verifyAppPin, hasPin } = useAuth();
  // Changing an existing PIN requires the current one first.
  const initialStep = hasPin ? 'verify' : 'create';
  const [step, setStep] = React.useState<'verify' | 'create' | 'confirm'>(initialStep);
  const [firstPin, setFirstPin] = React.useState('');

  // Reset only when the modal opens; saving a new PIN flips `hasPin` while
  // the modal is still visible and must not jump back to the verify step.
  const [wasVisible, setWasVisible] = React.useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setStep(hasPin ? 'verify' : 'create');
      setFirstPin('');
    }
  }

  const handleClose = () => {
    setStep(initialStep);
    setFirstPin('');
    onClose();
  };

  const handleVerifyCurrent = async (pin: string) => {
    const result = await verifyAppPin(pin);
    if (!result.success) {
      throw new Error(result.error || 'Current PIN is incorrect.');
    }
    setStep('create');
  };

  const handleFirstPin = (pin: string) => {
    setFirstPin(pin);
    setStep('confirm');
  };

  const handleConfirmPin = async (confirmPin: string) => {
    if (confirmPin !== firstPin) {
      throw new Error('PINs do not match. Please re-enter or go back.');
    }

    const res = await setAppPin(confirmPin);
    if (!res.success) {
      throw new Error(res.error || 'Failed to save PIN.');
    }

    setFirstPin('');
    onClose();
    onSuccess?.();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      statusBarTranslucent
      onRequestClose={handleClose}>
      <View className="flex-1 bg-background">
        {step === 'verify' ? (
          <AnimatedStepContainer key="verify-container" stepKey="verify">
            <PinScreen
              key="pin-verify-screen"
              title="Enter Current PIN"
              subtitle="Confirm your current 5-digit PIN before choosing a new one"
              doneButtonText="Continue"
              onSuccess={handleVerifyCurrent}
              allowCancel
              onCancel={handleClose}
            />
          </AnimatedStepContainer>
        ) : step === 'create' ? (
          <AnimatedStepContainer key="create-container" stepKey="create">
            <PinScreen
              key="pin-create-screen"
              title="Create 5-Digit PIN"
              subtitle="Choose a 5-digit security PIN to quickly unlock your app"
              stepIndicator="Step 1 of 2"
              doneButtonText="Continue"
              onSuccess={handleFirstPin}
              allowCancel
              onCancel={handleClose}
            />
          </AnimatedStepContainer>
        ) : (
          <AnimatedStepContainer key="confirm-container" stepKey="confirm">
            <PinScreen
              key="pin-confirm-screen"
              title="Confirm 5-Digit PIN"
              subtitle="Re-enter your 5-digit PIN to confirm"
              stepIndicator="Step 2 of 2"
              doneButtonText="Confirm & Set PIN"
              onSuccess={handleConfirmPin}
              allowCancel
              onCancel={() => {
                setStep('create');
                setFirstPin('');
              }}
            />
          </AnimatedStepContainer>
        )}
      </View>
    </Modal>
  );
}
