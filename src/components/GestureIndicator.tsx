import React, { useEffect, useState } from 'react';

type GestureType = 'one-finger' | 'two-finger' | 'pinch' | null;

interface Props {
  visible: boolean;
  gestureType: GestureType;
}

export const GestureIndicator: React.FC<Props> = ({ visible, gestureType }) => {
  const [message, setMessage] = useState('');
  
  useEffect(() => {
    switch (gestureType) {
      case 'one-finger':
        setMessage('↔️ Drag card with one finger');
        break;
      case 'two-finger':
        setMessage('🖐️ Pan canvas with two fingers');
        break;
      case 'pinch':
        setMessage('👌 Pinch to zoom');
        break;
      default:
        setMessage('');
        break;
    }
  }, [gestureType]);
  
  return (
    <div className={`gesture-indicator ${visible ? 'visible' : ''}`}>
      {message}
    </div>
  );
};

